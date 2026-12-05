import type { PrismaClient } from '@shotroom/db';
import type { UploadImageKind } from '@shotroom/shared';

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

/** One photo of the list, as the database holds it. The routes turn it into what the browser sees. */
export interface ImageRow {
  id: string;
  originalFilename: string;
  kind: UploadImageKind;
  status: ImageStatus;
  bytes: number;
  createdAt: Date;
  width: number | null;
  height: number | null;
  takenAt: Date | null;
  sha256: string | null;
  processedAt: Date | null;
  processingError: string | null;
  /** Storage keys of the two copies. Null until the worker has made them. */
  thumbnailKey: string | null;
  previewKey: string | null;
}

/** Everything the upload routes need from the database. Kept small so tests can use an in-memory copy. */
export interface ImageRepo {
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
  list(companyId: string): Promise<ImageRow[]>;
  /**
   * Hides finished photos (uploaded or failed) of one studio from now on, by setting `deletedAt`.
   * The files stay in storage. Returns how many photos were deleted.
   */
  deleteImages(companyId: string, imageIds: string[]): Promise<number>;
}

export function createPrismaImageRepo(prisma: PrismaClient): ImageRepo {
  return {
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
        include: {
          versions: { where: { kind: { in: ['ORIGINAL', 'PREVIEW', 'THUMBNAIL'] } } },
        },
      });
      return images.map((image) => {
        const version = (kind: 'ORIGINAL' | 'PREVIEW' | 'THUMBNAIL') =>
          image.versions.find((candidate) => candidate.kind === kind);
        return {
          id: image.id,
          originalFilename: image.originalFilename,
          kind: image.kind,
          status: image.status,
          bytes: Number(version('ORIGINAL')?.bytes ?? 0),
          createdAt: image.createdAt,
          width: image.width,
          height: image.height,
          takenAt: image.takenAt,
          sha256: version('ORIGINAL')?.sha256 ?? null,
          processedAt: image.processedAt,
          processingError: image.processingError,
          thumbnailKey: version('THUMBNAIL')?.storageKey ?? null,
          previewKey: version('PREVIEW')?.storageKey ?? null,
        };
      });
    },

    async deleteImages(companyId, imageIds) {
      const result = await prisma.image.updateMany({
        where: {
          id: { in: imageIds },
          companyId,
          deletedAt: null,
          status: { in: ['UPLOADED', 'FAILED'] },
        },
        data: { deletedAt: new Date() },
      });
      return result.count;
    },
  };
}
