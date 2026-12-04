import type { PrismaClient } from '@shotroom/db';
import type { ImageSummary, UploadImageKind } from '@shotroom/shared';

export type ImageStatus = 'UPLOADING' | 'UPLOADED' | 'FAILED';

/** An image that is being uploaded, together with its original file. */
export interface UploadRecord {
  imageId: string;
  companyId: string;
  kind: UploadImageKind;
  status: ImageStatus;
  storageKey: string;
  uploadId: string | null;
  bytes: number;
}

/** Everything the upload routes need from the database. Kept small so tests can use an in-memory copy. */
export interface ImageRepo {
  /**
   * Temporary until login exists (Stage 5): the oldest studio that is not deleted.
   * It is the studio created by `pnpm db:seed`.
   */
  currentCompanyId(): Promise<string | null>;
  createImage(input: {
    companyId: string;
    originalFilename: string;
    kind: UploadImageKind;
  }): Promise<string>;
  attachOriginal(input: {
    imageId: string;
    companyId: string;
    storageKey: string;
    contentType: string;
    bytes: number;
    uploadId: string;
  }): Promise<void>;
  findUpload(companyId: string, imageId: string): Promise<UploadRecord | null>;
  /** Moves the image to a final status and forgets the provider's upload id. */
  finishUpload(imageId: string, status: 'UPLOADED' | 'FAILED'): Promise<void>;
  list(companyId: string): Promise<ImageSummary[]>;
}

export function createPrismaImageRepo(prisma: PrismaClient): ImageRepo {
  return {
    async currentCompanyId() {
      const company = await prisma.company.findFirst({
        where: { deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
      return company?.id ?? null;
    },

    async createImage({ companyId, originalFilename, kind }) {
      const image = await prisma.image.create({
        data: { companyId, originalFilename, kind },
        select: { id: true },
      });
      return image.id;
    },

    async attachOriginal(input) {
      await prisma.imageVersion.create({
        data: {
          companyId: input.companyId,
          imageId: input.imageId,
          kind: 'ORIGINAL',
          storageKey: input.storageKey,
          contentType: input.contentType,
          bytes: BigInt(input.bytes),
          uploadId: input.uploadId,
        },
      });
    },

    async findUpload(companyId, imageId) {
      const image = await prisma.image.findFirst({
        where: { id: imageId, companyId, deletedAt: null },
        include: { versions: { where: { kind: 'ORIGINAL' } } },
      });
      const original = image?.versions[0];
      if (!image || !original) return null;
      return {
        imageId: image.id,
        companyId: image.companyId,
        kind: image.kind,
        status: image.status,
        storageKey: original.storageKey,
        uploadId: original.uploadId,
        bytes: Number(original.bytes),
      };
    },

    async finishUpload(imageId, status) {
      await prisma.$transaction([
        prisma.image.update({ where: { id: imageId }, data: { status } }),
        prisma.imageVersion.updateMany({ where: { imageId }, data: { uploadId: null } }),
      ]);
    },

    async list(companyId) {
      const images = await prisma.image.findMany({
        where: { companyId, deletedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 200,
        include: { versions: { where: { kind: 'ORIGINAL' } } },
      });
      return images.map((image) => ({
        id: image.id,
        originalFilename: image.originalFilename,
        kind: image.kind,
        status: image.status,
        bytes: Number(image.versions[0]?.bytes ?? 0),
        createdAt: image.createdAt.toISOString(),
      }));
    },
  };
}
