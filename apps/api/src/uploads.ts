import { imageVersionKey, type UploadStorage } from '@shotroom/storage';
import {
  UPLOAD_EXTENSIONS_LABEL,
  UPLOAD_PART_SIZE,
  completeUploadRequestSchema,
  createUploadRequestSchema,
  deleteImagesRequestSchema,
  partCountForSize,
  uploadExtension,
  uploadKindFromFilename,
  type CreateUploadResponse,
  type DeleteImagesResponse,
  type ImageListResponse,
  type ImageSummary,
  type ListPartsResponse,
  type SignPartResponse,
} from '@shotroom/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { StudioGuard } from './accounts';
import { fail } from './http';
import type { ImageRepo, ImageRow, UploadRecord } from './images';
import type { JobQueue } from './jobs';

export interface UploadDeps {
  repo: ImageRepo;
  storage: UploadStorage;
  /** Where finished uploads are handed to the worker. */
  jobs: JobQueue;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Upload routes. The browser sends the file straight to storage, in parts; the API only
 * creates the upload, signs the part addresses, and completes it.
 *
 * Every route first asks the guard which studio the signed-in user works in. Everything below
 * is scoped to that studio: an image id that belongs to another studio is simply "not found".
 */
export function registerUploadRoutes(app: FastifyInstance, deps: UploadDeps, guard: StudioGuard) {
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
    if (!body.success)
      return fail(reply, 400, 'Send a file name and a size between 1 byte and 1 GiB.');

    const { filename, bytes } = body.data;
    const kind = uploadKindFromFilename(filename);
    const extension = uploadExtension(filename);
    if (!kind || !extension) {
      return fail(
        reply,
        400,
        `This file type is not supported yet. Allowed: ${UPLOAD_EXTENSIONS_LABEL}.`,
      );
    }

    const imageId = await repo.createImage({ companyId, originalFilename: filename, kind });
    const storageKey = imageVersionKey(companyId, imageId, 'original', extension);
    const contentType = kind === 'JPEG' ? 'image/jpeg' : 'application/octet-stream';

    let uploadId: string | undefined;
    try {
      uploadId = await storage.create(storageKey, contentType);
      await repo.attachOriginal({ imageId, companyId, storageKey, contentType, bytes, uploadId });
    } catch (error) {
      // If storage already started the upload, throw it away so no unused parts are left behind.
      if (uploadId) await storage.abort(storageKey, uploadId).catch(() => {});
      await repo.finishUpload(imageId, 'FAILED').catch(() => {});
      request.log.error({ err: error }, 'could not start upload');
      return fail(reply, 502, 'Storage is not available. Try again in a moment.');
    }

    return {
      imageId,
      uploadId,
      partSize: UPLOAD_PART_SIZE,
      partCount: partCountForSize(bytes),
    };
  });

  app.get<{ Params: { imageId: string; partNumber: string } }>(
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
      const url = await storage.signPart(record.storageKey, record.uploadId, partNumber);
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
      const companyId = await guard(request, reply);
      if (!companyId) return reply;
      const record = await openUpload(companyId, request.params.imageId, reply);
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
        await repo.finishUpload(record.imageId, 'FAILED');
        return fail(
          reply,
          422,
          `The stored file is ${stored ?? 0} bytes but ${record.bytes} were expected.`,
        );
      }

      await repo.finishUpload(record.imageId, 'UPLOADED');
      // The upload is already safe. If the queue is down, the worker's sweep picks the photo up later.
      await jobs.processImage(record.imageId).catch((error: unknown) => {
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
    await repo.finishUpload(record.imageId, 'FAILED');
    return reply.code(204).send();
  });

  app.get('/images', async (request, reply): Promise<ImageListResponse | FastifyReply> => {
    const companyId = await guard(request, reply);
    if (!companyId) return reply;
    const rows = await repo.list(companyId);
    return { items: await Promise.all(rows.map((row) => toSummary(row, storage))) };
  });

  // A POST, not a DELETE with a body: some proxies drop the body of a DELETE.
  app.post(
    '/images/delete',
    async (request, reply): Promise<DeleteImagesResponse | FastifyReply> => {
      const companyId = await guard(request, reply);
      if (!companyId) return reply;
      const parsed = deleteImagesRequestSchema.safeParse(request.body);
      if (!parsed.success) return fail(reply, 400, 'Choose between 1 and 500 photos to delete.');
      const imageIds = [...new Set(parsed.data.imageIds)];
      return { deleted: await repo.deleteImages(companyId, imageIds) };
    },
  );
}

/** What the browser sees of one photo: its state, and temporary addresses for the two copies. */
async function toSummary(row: ImageRow, storage: UploadStorage): Promise<ImageSummary> {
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
    previewState,
    width: row.width,
    height: row.height,
    // The camera's clock has no time zone, so none is shown: "2024-03-09T14:05:06".
    takenAt: row.takenAt ? row.takenAt.toISOString().slice(0, 19) : null,
    sha256: row.sha256,
    thumbnailUrl,
    previewUrl,
    problem: row.processingError,
  };
}
