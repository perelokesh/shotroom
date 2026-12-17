import type { Db } from '@shotroom/db';
import type { AbandonedUploadsRepo } from './abandoned-uploads';
import type { CopyKind, CopyRepo } from './make-copy';
import type { LogoRepo } from './process-logo';
import type { PurgeRepo } from './purge-deleted';
import type { ImageToProcess, ProcessedImage, ProcessingRepo, StoredCopy } from './process-image';

/*
 * Every query of a job names the job's studio (companyId) next to the photo's id, so the database's
 * tenant guard lets it through. Only the sweeps that look across every studio (waiting photos,
 * unfinished uploads, the purge) list rows unscoped; what they find is then changed one row at a time,
 * scoped to that row's own studio.
 */

export function createPrismaProcessingRepo(prisma: Db): ProcessingRepo {
  const sweep = prisma.$unscoped(
    'worker sweep: uploaded photos that never got a job, in every studio',
  );
  return {
    async find({ companyId, imageId }) {
      const image = await prisma.image.findFirst({
        where: { id: imageId, companyId, deletedAt: null },
        include: { versions: { where: { kind: 'ORIGINAL' } } },
      });
      const original = image?.versions[0];
      if (!image || !original) return null;
      const found: ImageToProcess = {
        imageId: image.id,
        companyId: image.companyId,
        kind: image.kind,
        status: image.status,
        processedAt: image.processedAt,
        original: { storageKey: original.storageKey, bytes: Number(original.bytes) },
      };
      return found;
    },

    async save(result: ProcessedImage) {
      const copy = (kind: 'PREVIEW' | 'GRID' | 'THUMBNAIL', stored: StoredCopy) => {
        const fields = {
          storageKey: stored.storageKey,
          contentType: stored.contentType,
          bytes: BigInt(stored.bytes),
          width: stored.width,
          height: stored.height,
        };
        return prisma.imageVersion.upsert({
          where: { imageId_kind: { imageId: result.imageId, kind }, companyId: result.companyId },
          create: { companyId: result.companyId, imageId: result.imageId, kind, ...fields },
          update: fields,
        });
      };

      await prisma.$transaction([
        prisma.image.updateMany({
          where: { id: result.imageId, companyId: result.companyId },
          data: {
            width: result.width,
            height: result.height,
            takenAt: result.takenAt,
            processedAt: new Date(),
            processingError: result.problem,
            duplicateOfId: result.duplicateOfId,
          },
        }),
        prisma.imageVersion.updateMany({
          where: { imageId: result.imageId, companyId: result.companyId, kind: 'ORIGINAL' },
          data: { sha256: result.sha256 },
        }),
        ...(result.preview ? [copy('PREVIEW', result.preview)] : []),
        ...(result.grid ? [copy('GRID', result.grid)] : []),
        ...(result.thumbnail ? [copy('THUMBNAIL', result.thumbnail)] : []),
      ]);
    },

    async findDuplicate(companyId, imageId, sha256) {
      const earlier = await prisma.imageVersion.findFirst({
        where: {
          companyId,
          sha256,
          kind: 'ORIGINAL',
          imageId: { not: imageId },
          image: { deletedAt: null, status: 'UPLOADED' },
        },
        orderBy: { createdAt: 'asc' },
        select: { imageId: true },
      });
      return earlier?.imageId ?? null;
    },

    async giveUp({ companyId, imageId }, problem) {
      await prisma.image.updateMany({
        where: { id: imageId, companyId, processedAt: null },
        data: { processedAt: new Date(), processingError: problem },
      });
    },

    async listWaiting({ olderThanSeconds, limit }) {
      const images = await sweep.image.findMany({
        where: {
          status: 'UPLOADED',
          processedAt: null,
          deletedAt: null,
          updatedAt: { lt: new Date(Date.now() - olderThanSeconds * 1000) },
        },
        orderBy: { updatedAt: 'asc' },
        take: limit,
        select: { id: true, companyId: true },
      });
      return images.map((image) => ({ companyId: image.companyId, imageId: image.id }));
    },
  };
}

export function createPrismaAbandonedUploadsRepo(prisma: Db): AbandonedUploadsRepo {
  const sweep = prisma.$unscoped('worker sweep: unfinished uploads, in every studio');
  return {
    async listAbandoned({ olderThanSeconds, limit }) {
      // Deleted photos are included: their parts take space all the same.
      const versions = await sweep.imageVersion.findMany({
        where: {
          kind: 'ORIGINAL',
          uploadId: { not: null },
          image: {
            status: 'UPLOADING',
            createdAt: { lt: new Date(Date.now() - olderThanSeconds * 1000) },
          },
        },
        orderBy: { createdAt: 'asc' },
        take: limit,
        select: { companyId: true, imageId: true, storageKey: true, uploadId: true },
      });
      return versions.flatMap(({ companyId, imageId, storageKey, uploadId }) =>
        uploadId ? [{ companyId, imageId, storageKey, uploadId }] : [],
      );
    },

    async markAbandoned({ companyId, imageId }, problem) {
      return prisma.$transaction(async (tx) => {
        const marked = await tx.image.updateMany({
          where: { id: imageId, companyId, status: 'UPLOADING' },
          data: { status: 'FAILED', processingError: problem },
        });
        if (marked.count === 0) return false;
        await tx.imageVersion.updateMany({
          where: { imageId, companyId },
          data: { uploadId: null },
        });
        return true;
      });
    },
  };
}

export function createPrismaCopyRepo(prisma: Db): CopyRepo {
  return {
    async findForCopy({ companyId, imageId }) {
      const image = await prisma.image.findFirst({
        where: { id: imageId, companyId, deletedAt: null, status: 'UPLOADED' },
        include: {
          versions: {
            where: { kind: { in: ['ORIGINAL', 'PREVIEW', 'JPEG_COPY', 'WEB_COPY', 'GRID'] } },
          },
        },
      });
      const original = image?.versions.find((version) => version.kind === 'ORIGINAL');
      if (!image || !original) return null;
      const preview = image.versions.find((version) => version.kind === 'PREVIEW');
      return {
        imageId: image.id,
        companyId: image.companyId,
        kind: image.kind,
        original: { storageKey: original.storageKey, bytes: Number(original.bytes) },
        preview: preview ? { storageKey: preview.storageKey, bytes: Number(preview.bytes) } : null,
        existing: image.versions
          .map((version) => version.kind)
          .filter(
            (kind): kind is CopyKind =>
              kind === 'JPEG_COPY' || kind === 'WEB_COPY' || kind === 'GRID',
          ),
      };
    },

    async saveCopy({ imageId, companyId, kind, storageKey, contentType, bytes, width, height }) {
      const fields = { storageKey, contentType, bytes: BigInt(bytes), width, height };
      await prisma.imageVersion.upsert({
        where: { imageId_kind: { imageId, kind }, companyId },
        create: { imageId, companyId, kind, ...fields },
        update: fields,
      });
    },
  };
}

export function createPrismaPurgeRepo(prisma: Db): PurgeRepo {
  // The purge is about deleted photos, so it reads without the soft-delete filter. It lists them
  // across every studio, then removes each one scoped to its own studio.
  const everything = prisma.$withDeleted();
  const sweep = prisma
    .$unscoped('worker purge: photos deleted long ago, in every studio')
    .$withDeleted();
  return {
    async listExpired({ deletedBefore, limit }) {
      const images = await sweep.image.findMany({
        where: { deletedAt: { lt: deletedBefore } },
        orderBy: { deletedAt: 'asc' },
        take: limit,
        select: { id: true, companyId: true, versions: { select: { storageKey: true } } },
      });
      return images.map((image) => ({
        companyId: image.companyId,
        imageId: image.id,
        storageKeys: image.versions.map((version) => version.storageKey),
      }));
    },

    async remove({ companyId, imageId }, deletedBefore) {
      return everything.$transaction(async (tx) => {
        const still = await tx.image.findFirst({
          where: { id: imageId, companyId, deletedAt: { lt: deletedBefore } },
          select: { id: true },
        });
        if (!still) return false;
        await tx.shareLike.deleteMany({ where: { imageId, companyId } });
        await tx.shareLinkImage.deleteMany({ where: { imageId, companyId } });
        await tx.image.deleteMany({ where: { id: imageId, companyId } }); // its versions go with it
        return true;
      });
    },
  };
}

export function createPrismaLogoRepo(prisma: Db): LogoRepo {
  return {
    async findUpload(companyId) {
      const profile = await prisma.studioProfile.findUnique({
        where: { companyId },
        select: { logoUploadKey: true, logoKey: true },
      });
      return profile ? { uploadKey: profile.logoUploadKey, logoKey: profile.logoKey } : null;
    },

    async setLogo(companyId, uploadKey, { logoKey, suggestedAccent }) {
      // Only if this upload is still the newest: a later upload (or a removal) wins.
      const result = await prisma.studioProfile.updateMany({
        where: { companyId, logoUploadKey: uploadKey },
        data: { logoKey, suggestedAccent, logoUploadKey: null },
      });
      return result.count > 0;
    },

    async dropUpload(companyId, uploadKey) {
      await prisma.studioProfile.updateMany({
        where: { companyId, logoUploadKey: uploadKey },
        data: { logoUploadKey: null },
      });
    },
  };
}
