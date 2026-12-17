import { imageVersionKey, type UploadStorage } from '@shotroom/storage';
import {
  IMAGE_LOOKUP_MAX,
  IMAGE_PAGE_SIZE,
  libraryViewSchema,
  md5Schema,
  UPLOAD_PART_SIZE,
  completeUploadRequestSchema,
  createUploadRequestSchema,
  deleteImagesRequestSchema,
  partCountForSize,
  tagImagesRequestSchema,
  tagNameSchema,
  uploadExtension,
  uploadKindFromFilename,
  uploadRefusal,
  type CreateUploadResponse,
  type DeleteImagesResponse,
  type ImageListResponse,
  type LibraryPhoto,
  type ListPartsResponse,
  type RestoreImagesResponse,
  type SignPartResponse,
  type TagImagesResponse,
  type TagListResponse,
} from '@shotroom/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MemberGuard, StudioGuard } from './accounts';
import { fail } from './http';
import {
  decodeCursor,
  encodeCursor,
  type ImageRepo,
  type ImageRow,
  type UploadRecord,
} from './images';
import type { JobQueue } from './jobs';

export interface UploadDeps {
  repo: ImageRepo;
  storage: UploadStorage;
  /** Where finished uploads are handed to the worker. */
  jobs: JobQueue;
  /** The most bytes of originals one studio may store. No limit when left out. */
  storageLimitBytes?: number;
}

/** "1.2 TB", "640 GB": sizes in the studio's words, counted in 1000s like Finder. */
function formatSize(bytes: number): string {
  if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(1)} TB`;
  return `${Math.round(bytes / 1e9)} GB`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Upload routes. The browser sends the file straight to storage, in parts; the API only
 * creates the upload, signs the part addresses, and completes it.
 *
 * Every route first asks the guard which studio the signed-in user works in. Everything below
 * is scoped to that studio: an image id that belongs to another studio is simply "not found".
 */
export function registerUploadRoutes(
  app: FastifyInstance,
  deps: UploadDeps,
  guard: StudioGuard,
  /** For deleting: only the studio owner. */
  ownerGuard: StudioGuard = guard,
  /**
   * For completing an upload, which also says who sent it (the activity log). Left out (some
   * tests): `guard`, and the activity line names no one.
   */
  memberGuard?: MemberGuard,
) {
  const { repo, storage, jobs } = deps;

  /** Finds an upload that is still in progress, or answers with the right error. */
  async function openUpload(
    companyId: string,
    imageId: string,
    reply: FastifyReply,
  ): Promise<UploadRecord | null> {
    const record = UUID.test(imageId) ? await repo.findUpload(companyId, imageId) : null;
    if (!record) {
      void fail(reply, 404, 'Upload not found.');
      return null;
    }
    if (record.status !== 'UPLOADING' || !record.uploadId) {
      void fail(reply, 409, 'This upload is already finished.');
      return null;
    }
    return record;
  }

  app.post('/uploads', async (request, reply): Promise<CreateUploadResponse | FastifyReply> => {
    const companyId = await guard(request, reply);
    if (!companyId) return reply;

    const body = createUploadRequestSchema.safeParse(request.body);
    if (!body.success) {
      return fail(reply, 400, 'Send the project, a file name and a size between 1 byte and 1 GiB.');
    }

    const { projectId, eventId, filename, bytes, firstPartMd5 } = body.data;
    // Another studio's project, or a deleted one, is simply not found.
    if (!(await repo.findProject(companyId, projectId))) {
      return fail(reply, 404, 'Project not found. Choose another project.');
    }
    // The same for an event: deleted, another project's or another studio's.
    if (eventId && !(await repo.findEvent(companyId, projectId, eventId))) {
      return fail(reply, 404, 'Event not found in this project. Reload the page.');
    }
    if (deps.storageLimitBytes !== undefined) {
      const used = await repo.storageUsed(companyId);
      if (used + bytes > deps.storageLimitBytes) {
        return fail(
          reply,
          413,
          `Your studio has used ${formatSize(used)} of its ${formatSize(deps.storageLimitBytes)}. Delete photos you no longer need to make room.`,
        );
      }
    }
    const kind = uploadKindFromFilename(filename);
    const extension = uploadExtension(filename);
    if (!kind || !extension) {
      // The same sentence the web app shows before sending anything.
      return fail(reply, 400, uploadRefusal(filename) ?? 'This file type is not supported.');
    }

    const imageId = await repo.createImage({
      companyId,
      projectId,
      eventId: eventId ?? null,
      originalFilename: filename,
      kind,
    });
    const storageKey = imageVersionKey(companyId, imageId, 'original', extension);
    const contentType = CONTENT_TYPES[kind];

    let uploadId: string | undefined;
    try {
      uploadId = await storage.create(storageKey, contentType);
      await repo.attachOriginal({ imageId, companyId, storageKey, contentType, bytes, uploadId });
    } catch (error) {
      // If storage already started the upload, throw it away so no unused parts are left behind.
      if (uploadId) await storage.abort(storageKey, uploadId).catch(() => {});
      await repo.finishUpload(companyId, imageId, 'FAILED').catch(() => {});
      request.log.error({ err: error }, 'could not start upload');
      return fail(reply, 502, 'Storage is not available. Try again in a moment.');
    }

    const partCount = partCountForSize(bytes);
    return {
      imageId,
      uploadId,
      partSize: UPLOAD_PART_SIZE,
      partCount,
      ...(partCount === 1 && firstPartMd5
        ? { firstPartUrl: await storage.signPart(storageKey, uploadId, 1, firstPartMd5) }
        : {}),
    };
  });

  app.get<{ Params: { imageId: string; partNumber: string }; Querystring: { md5?: string } }>(
    '/uploads/:imageId/parts/:partNumber/url',
    async (request, reply): Promise<SignPartResponse | FastifyReply> => {
      const companyId = await guard(request, reply);
      if (!companyId) return reply;
      const record = await openUpload(companyId, request.params.imageId, reply);
      if (!record?.uploadId) return reply;

      const partNumber = Number(request.params.partNumber);
      if (
        !Number.isInteger(partNumber) ||
        partNumber < 1 ||
        partNumber > partCountForSize(record.bytes)
      ) {
        return fail(reply, 400, 'That part number does not belong to this file.');
      }
      const md5 = md5Schema.safeParse(request.query.md5);
      if (!md5.success)
        return fail(reply, 400, "Send the part's MD5 checksum, so storage can check it.");
      const url = await storage.signPart(record.storageKey, record.uploadId, partNumber, md5.data);
      return { url };
    },
  );

  app.get<{ Params: { imageId: string } }>(
    '/uploads/:imageId/parts',
    async (request, reply): Promise<ListPartsResponse | FastifyReply> => {
      const companyId = await guard(request, reply);
      if (!companyId) return reply;
      const record = await openUpload(companyId, request.params.imageId, reply);
      if (!record?.uploadId) return reply;
      return { parts: await storage.listParts(record.storageKey, record.uploadId) };
    },
  );

  app.post<{ Params: { imageId: string } }>(
    '/uploads/:imageId/complete',
    async (request, reply) => {
      const member = memberGuard
        ? await memberGuard(request, reply)
        : await guard(request, reply).then((id) => (id ? { companyId: id, userId: null } : null));
      if (!member) return reply;
      const record = await openUpload(member.companyId, request.params.imageId, reply);
      if (!record?.uploadId) return reply;

      const body = completeUploadRequestSchema.safeParse(request.body);
      if (!body.success) return fail(reply, 400, 'Send the list of uploaded parts.');

      const expected = partCountForSize(record.bytes);
      const numbers = new Set(body.data.parts.map((part) => part.partNumber));
      if (body.data.parts.length !== expected || numbers.size !== expected) {
        return fail(reply, 400, `Expected ${expected} parts, got ${body.data.parts.length}.`);
      }
      for (let n = 1; n <= expected; n++) {
        if (!numbers.has(n)) return fail(reply, 400, `Part ${n} is missing.`);
      }

      try {
        await storage.complete(record.storageKey, record.uploadId, body.data.parts);
      } catch (error) {
        request.log.error({ err: error }, 'could not complete upload');
        return fail(reply, 502, 'Storage could not join the parts. Upload the file again.');
      }

      // The stored file must be exactly as large as the browser said. Otherwise something was cut off.
      const stored = await storage.size(record.storageKey);
      if (stored !== record.bytes) {
        await repo.finishUpload(record.companyId, record.imageId, 'FAILED');
        return fail(
          reply,
          422,
          `The stored file is ${stored ?? 0} bytes but ${record.bytes} were expected.`,
        );
      }

      await repo.finishUpload(record.companyId, record.imageId, 'UPLOADED', {
        actorUserId: member.userId,
        batchId: body.data.batchId ?? null,
      });
      // The upload is already safe. If the queue is down, the worker's sweep picks the photo up later.
      await jobs.processImage(record.companyId, record.imageId).catch((error: unknown) => {
        request.log.error({ err: error }, 'could not queue the photo for processing');
      });
      return { imageId: record.imageId, status: 'UPLOADED' as const };
    },
  );

  app.delete<{ Params: { imageId: string } }>('/uploads/:imageId', async (request, reply) => {
    const companyId = await guard(request, reply);
    if (!companyId) return reply;
    const record = await openUpload(companyId, request.params.imageId, reply);
    if (!record?.uploadId) return reply;

    await storage.abort(record.storageKey, record.uploadId).catch((error: unknown) => {
      request.log.warn({ err: error }, 'could not abort upload in storage');
    });
    await repo.finishUpload(record.companyId, record.imageId, 'FAILED');
    return reply.code(204).send();
  });

  /**
   * The library, a page at a time: ?view=all|processing|attention|deleted&cursor=...
   * Add &projectId=<id> for only the photos of one project; the counts are then that project's.
   * Or &eventId=<id> for the photos filed under one event, and that event's counts.
   * Or, with ?ids=a,b,c, just those photos (how the page follows photos the worker is preparing,
   * without signing every thumbnail of the library again).
   */
  app.get<{
    Querystring: {
      view?: string;
      cursor?: string;
      ids?: string;
      tag?: string;
      projectId?: string;
      eventId?: string;
    };
  }>('/images', async (request, reply): Promise<ImageListResponse | FastifyReply> => {
    const companyId = await guard(request, reply);
    if (!companyId) return reply;
    const { ids, cursor } = request.query;
    const view = libraryViewSchema.safeParse(request.query.view ?? 'all');
    if (!view.success) return fail(reply, 400, 'Choose all, processing, attention or deleted.');
    const after = cursor ? decodeCursor(cursor) : null;
    if (cursor && !after) return fail(reply, 400, 'That page does not exist. Reload the page.');
    const tag = request.query.tag ? tagNameSchema.safeParse(request.query.tag) : null;
    if (tag && !tag.success) return fail(reply, 400, 'Tags are 1 to 40 characters long.');
    const { projectId } = request.query;
    if (projectId !== undefined && !UUID.test(projectId)) {
      return fail(reply, 400, 'That project does not exist.');
    }
    const { eventId } = request.query;
    if (eventId !== undefined && !UUID.test(eventId)) {
      return fail(reply, 400, 'That event does not exist.');
    }

    let rows: ImageRow[];
    let next = null;
    if (ids !== undefined) {
      const wanted = [...new Set(ids.split(',').filter((id) => UUID.test(id)))];
      if (wanted.length > IMAGE_LOOKUP_MAX) {
        return fail(reply, 400, `Ask for at most ${IMAGE_LOOKUP_MAX} photos at a time.`);
      }
      rows = wanted.length > 0 ? await repo.findByIds(companyId, wanted) : [];
    } else {
      ({ rows, next } = await repo.list({
        companyId,
        view: view.data,
        tag: tag?.data ?? null,
        ...(projectId ? { projectId } : {}),
        ...(eventId ? { eventId } : {}),
        after,
        limit: IMAGE_PAGE_SIZE,
      }));
    }
    const [items, counts] = await Promise.all([
      Promise.all(rows.map((row) => toSummary(row, storage))),
      ids === undefined
        ? repo.counts(companyId, projectId ?? null, eventId ?? null)
        : repo.counts(companyId, null),
    ]);
    return { items, nextCursor: next ? encodeCursor(next) : null, counts };
  });

  app.get('/tags', async (request, reply): Promise<TagListResponse | FastifyReply> => {
    const companyId = await guard(request, reply);
    if (!companyId) return reply;
    return { tags: await repo.listTags(companyId) };
  });

  for (const action of ['tag', 'untag'] as const) {
    app.post(
      `/images/${action}`,
      async (request, reply): Promise<TagImagesResponse | FastifyReply> => {
        const companyId = await guard(request, reply);
        if (!companyId) return reply;
        const parsed = tagImagesRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return fail(
            reply,
            400,
            'Choose between 1 and 500 photos, and a tag of 1 to 40 characters.',
          );
        }
        const imageIds = [...new Set(parsed.data.imageIds)];
        const changed =
          action === 'tag'
            ? await repo.tagImages(companyId, imageIds, parsed.data.name)
            : await repo.untagImages(companyId, imageIds, parsed.data.name);
        return { changed };
      },
    );
  }

  // Recently deleted: photos come back as they were, within DELETED_KEPT_DAYS of being deleted.
  app.post(
    '/images/restore',
    async (request, reply): Promise<RestoreImagesResponse | FastifyReply> => {
      const companyId = await guard(request, reply);
      if (!companyId) return reply;
      const parsed = deleteImagesRequestSchema.safeParse(request.body);
      if (!parsed.success) return fail(reply, 400, 'Choose between 1 and 500 photos to restore.');
      return { restored: await repo.restoreImages(companyId, [...new Set(parsed.data.imageIds)]) };
    },
  );

  // A POST, not a DELETE with a body: some proxies drop the body of a DELETE.
  app.post(
    '/images/delete',
    async (request, reply): Promise<DeleteImagesResponse | FastifyReply> => {
      const companyId = await ownerGuard(request, reply);
      if (!companyId) return reply;
      const parsed = deleteImagesRequestSchema.safeParse(request.body);
      if (!parsed.success) return fail(reply, 400, 'Choose between 1 and 500 photos to delete.');
      const imageIds = [...new Set(parsed.data.imageIds)];
      const { deleted, unfinished } = await repo.deleteImages(companyId, imageIds);
      // Unfinished uploads: free the parts already in storage. If this fails, the bucket's
      // clean-up rule removes them after a few days.
      await Promise.all(
        unfinished.map(({ storageKey, uploadId }) =>
          storage.abort(storageKey, uploadId).catch((error: unknown) => {
            request.log.warn({ err: error }, 'could not abort a deleted upload in storage');
          }),
        ),
      );
      return { deleted };
    },
  );
}

const CONTENT_TYPES = {
  JPEG: 'image/jpeg',
  RAW: 'application/octet-stream',
} as const;

/** What the browser sees of one photo: its state, and temporary addresses for the two copies. */
async function toSummary(row: ImageRow, storage: UploadStorage): Promise<LibraryPhoto> {
  const hasCopies = row.thumbnailKey !== null && row.previewKey !== null;
  const previewState = hasCopies
    ? 'READY'
    : row.status === 'FAILED' || row.processedAt
      ? 'UNAVAILABLE'
      : 'PENDING';
  const [thumbnailUrl, previewUrl] =
    row.thumbnailKey && row.previewKey
      ? await Promise.all([
          storage.signDownload(row.thumbnailKey),
          storage.signDownload(row.previewKey),
        ])
      : [null, null];
  return {
    id: row.id,
    originalFilename: row.originalFilename,
    kind: row.kind,
    status: row.status,
    bytes: row.bytes,
    createdAt: row.createdAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
    previewState,
    width: row.width,
    height: row.height,
    // The camera's clock has no time zone, so none is shown: "2024-03-09T14:05:06".
    takenAt: row.takenAt ? row.takenAt.toISOString().slice(0, 19) : null,
    sha256: row.sha256,
    thumbnailUrl,
    previewUrl,
    problem: row.processingError,
    duplicateOf: row.duplicateOf,
    tags: row.tags,
    project: row.project,
    eventId: row.eventId,
  };
}
