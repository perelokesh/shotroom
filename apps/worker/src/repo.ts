import type { PrismaClient } from '@shotroom/db';
import type { ImageToProcess, ProcessedImage, ProcessingRepo, StoredCopy } from './process-image';

export function createPrismaProcessingRepo(prisma: PrismaClient): ProcessingRepo {
  return {
    async find(imageId) {
      const image = await prisma.image.findFirst({
        where: { id: imageId, deletedAt: null },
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
      const copy = (kind: 'PREVIEW' | 'THUMBNAIL', stored: StoredCopy) => {
        const fields = {
          storageKey: stored.storageKey,
          contentType: 'image/jpeg',
          bytes: BigInt(stored.bytes),
          width: stored.width,
          height: stored.height,
        };
        return prisma.imageVersion.upsert({
          where: { imageId_kind: { imageId: result.imageId, kind } },
          create: { companyId: result.companyId, imageId: result.imageId, kind, ...fields },
          update: fields,
        });
      };

      await prisma.$transaction([
        prisma.image.update({
          where: { id: result.imageId },
          data: {
            width: result.width,
            height: result.height,
            takenAt: result.takenAt,
            processedAt: new Date(),
            processingError: result.problem,
          },
        }),
        prisma.imageVersion.updateMany({
          where: { imageId: result.imageId, kind: 'ORIGINAL' },
          data: { sha256: result.sha256 },
        }),
        ...(result.preview ? [copy('PREVIEW', result.preview)] : []),
        ...(result.thumbnail ? [copy('THUMBNAIL', result.thumbnail)] : []),
      ]);
    },

    async giveUp(imageId, problem) {
      await prisma.image.updateMany({
        where: { id: imageId, processedAt: null },
        data: { processedAt: new Date(), processingError: problem },
      });
    },

    async listWaiting({ olderThanSeconds, limit }) {
      const images = await prisma.image.findMany({
        where: {
          status: 'UPLOADED',
          processedAt: null,
          deletedAt: null,
          updatedAt: { lt: new Date(Date.now() - olderThanSeconds * 1000) },
        },
        orderBy: { updatedAt: 'asc' },
        take: limit,
        select: { id: true },
      });
      return images.map((image) => image.id);
    },
  };
}
