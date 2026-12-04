import { imageVersionKey, type UploadStorage } from '@shotroom/storage';
import {
  UPLOAD_EXTENSIONS_LABEL,
  UPLOAD_PART_SIZE,
  completeUploadRequestSchema,
  createUploadRequestSchema,
  partCountForSize,
  uploadExtension,
  uploadKindFromFilename,
  type CreateUploadResponse,
  type ImageListResponse,
  type ListPartsResponse,
  type SignPartResponse,
} from '@shotroom/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ImageRepo, UploadRecord } from './images';

export interface UploadDeps {
  repo: ImageRepo;
  storage: UploadStorage;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(reply: FastifyReply, status: number, error: string) {
  return reply.code(status).send({ error });
}

/**
 * Upload routes. The browser sends the file straight to storage, in parts; the API only
 * creates the upload, signs the part addresses, and completes it.
 *
 * TEMPORARY: there is no login yet, so every request acts for the seeded studio.
 * These routes must never be deployed in this form. Stage 5 puts login in front of them.
 */
export function registerUploadRoutes(app: FastifyInstance, deps: UploadDeps) {
  const { repo, storage } = deps;

  async function companyOr503(reply: FastifyReply): Promise<string | null> {
    const companyId = await repo.currentCompanyId();
    if (!companyId) {
      void fail(reply, 503, 'No studio exists yet. Run "pnpm db:seed" first.');
      return null;
    }
    return companyId;
  }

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
    const companyId = await companyOr503(reply);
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

    let uploadId: string;
    try {
      uploadId = await storage.create(storageKey, contentType);
      await repo.attachOriginal({ imageId, companyId, storageKey, contentType, bytes, uploadId });
    } catch (error) {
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
      const companyId = await companyOr503(reply);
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
      const companyId = await companyOr503(reply);
      if (!companyId) return reply;
      const record = await openUpload(companyId, request.params.imageId, reply);
      if (!record?.uploadId) return reply;
      return { parts: await storage.listParts(record.storageKey, record.uploadId) };
    },
  );

  app.post<{ Params: { imageId: string } }>(
    '/uploads/:imageId/complete',
    async (request, reply) => {
      const companyId = await companyOr503(reply);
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
      return { imageId: record.imageId, status: 'UPLOADED' as const };
    },
  );

  app.delete<{ Params: { imageId: string } }>('/uploads/:imageId', async (request, reply) => {
    const companyId = await companyOr503(reply);
    if (!companyId) return reply;
    const record = await openUpload(companyId, request.params.imageId, reply);
    if (!record?.uploadId) return reply;

    await storage.abort(record.storageKey, record.uploadId).catch((error: unknown) => {
      request.log.warn({ err: error }, 'could not abort upload in storage');
    });
    await repo.finishUpload(record.imageId, 'FAILED');
    return reply.code(204).send();
  });

  app.get('/images', async (_request, reply): Promise<ImageListResponse | FastifyReply> => {
    const companyId = await companyOr503(reply);
    if (!companyId) return reply;
    return { items: await repo.list(companyId) };
  });
}
