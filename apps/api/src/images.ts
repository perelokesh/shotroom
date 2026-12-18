import type { Db, Prisma, PrismaClient } from '@shotroom/db';
import {
  DELETED_KEPT_DAYS,
  type LibraryCounts,
  type LibraryView,
  type UploadImageKind,
} from '@shotroom/shared';
import { advanceDelivery, recordActivity, uploadBatchKey } from './activity';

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
  deletedAt: Date | null;
  width: number | null;
  height: number | null;
  takenAt: Date | null;
  sha256: string | null;
  processedAt: Date | null;
  processingError: string | null;
  /** An earlier photo with exactly the same original file. */
  duplicateOf: { id: string; originalFilename: string } | null;
  /** Tag names, alphabetical. */
  tags: string[];
  /** The project the photo belongs to. */
  project: { id: string; name: string };
  eventId: string | null;
  /** Storage keys of the two copies. Null until the worker has made them. */
  thumbnailKey: string | null;
  previewKey: string | null;
}

/** Who sent a file, and the batch it came in (the browser's random id), for the activity log. */
export interface UploadActivity {
  actorUserId: string | null;
  /** Null: an older page that sends no batch id; the file is a line of its own. */
  batchId: string | null;
}

/** Everything the upload routes need from the database. Kept small so tests can use an in-memory copy. */
export interface ImageRepo {
  /** A project of the studio that is not deleted, or null. Photos are uploaded into one. */
  findProject(companyId: string, projectId: string): Promise<{ id: string; name: string } | null>;
  /** An event of that project, not deleted, or null. A photo can be uploaded straight into one. */
  findEvent(
    companyId: string,
    projectId: string,
    eventId: string,
  ): Promise<{ id: string; name: string } | null>;
  createImage(input: {
    companyId: string;
    projectId: string;
    /** The event of the project it is filed under, if any. */
    eventId?: string | null;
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
  /**
   * Moves the image to a final status and forgets the provider's upload id. With `activity`, a photo
   * that arrived (UPLOADED) also counts up its batch's line of the activity log, in the same
   * transaction.
   */
  finishUpload(
    companyId: string,
    imageId: string,
    status: 'UPLOADED' | 'FAILED',
    activity?: UploadActivity,
  ): Promise<void>;
  /** One page of the library, newest first. */
  list(query: ListQuery): Promise<{ rows: ImageRow[]; next: PageCursor | null }>;
  /** Photos of the library (not deleted) by id, for following the ones still being prepared. */
  findByIds(companyId: string, imageIds: string[]): Promise<ImageRow[]>;
  /**
   * How many photos each filter shows, over the whole library, one project (projectId) or one
   * event (eventId).
   */
  counts(
    companyId: string,
    projectId?: string | null,
    eventId?: string | null,
  ): Promise<LibraryCounts>;
  /** Bytes of originals the studio stores, Recently deleted included (they still take space). */
  storageUsed(companyId: string): Promise<number>;
  /** Brings deleted photos back, if they were deleted less than DELETED_KEPT_DAYS ago. */
  restoreImages(companyId: string, imageIds: string[]): Promise<number>;
  /**
   * Hides photos of one studio from now on, by setting `deletedAt`. The files stay in storage.
   * Unfinished uploads are deleted too (marked FAILED); their storage upload is returned so the
   * caller can throw its parts away.
   */
  deleteImages(companyId: string, imageIds: string[]): Promise<DeleteResult>;
  /** The studio's tags with how many photos (not deleted) carry each, alphabetical. */
  listTags(companyId: string): Promise<{ name: string; count: number }[]>;
  /** Puts a tag on photos, making the tag if it is new. Returns how many photos gained it. */
  tagImages(companyId: string, imageIds: string[], name: string): Promise<number>;
  /** Takes a tag off photos. A tag no photo carries any more is forgotten. */
  untagImages(companyId: string, imageIds: string[], name: string): Promise<number>;
}

/** Where a page starts: after this photo, in newest-first order. */
export interface PageCursor {
  createdAt: Date;
  id: string;
}

export interface ListQuery {
  companyId: string;
  view: LibraryView;
  /** Only photos with this tag (matched without case). */
  tag: string | null;
  /** Only photos of this project. */
  projectId?: string | null;
  /** Only photos filed under this event. */
  eventId?: string | null;
  after: PageCursor | null;
  limit: number;
}

/** "2026-12-06T10:00:00.000Z" and an id become one opaque string for the browser, and back. */
export function encodeCursor(cursor: PageCursor): string {
  return Buffer.from(`${cursor.createdAt.toISOString()}|${cursor.id}`).toString('base64url');
}

export function decodeCursor(value: string): PageCursor | null {
  const [time, id] = Buffer.from(value, 'base64url').toString().split('|');
  const createdAt = new Date(time ?? '');
  if (!id || Number.isNaN(createdAt.getTime())) return null;
  return { createdAt, id };
}

/** The oldest deletion that can still be restored. */
export function restorableSince(now = new Date()): Date {
  return new Date(now.getTime() - DELETED_KEPT_DAYS * 24 * 60 * 60 * 1000);
}

/** Which photos each filter shows. The same rules as the tiles' groups in the web app. */
function viewWhere(
  companyId: string,
  view: LibraryView,
  tag: string | null = null,
  projectId: string | null = null,
  eventId: string | null = null,
): Prisma.ImageWhereInput {
  const filters: Prisma.ImageWhereInput[] = [viewOnly(companyId, view)];
  if (tag)
    filters.push({ tags: { some: { tag: { name: { equals: tag, mode: 'insensitive' } } } } });
  if (projectId) filters.push({ projectId });
  if (eventId) filters.push({ eventId });
  return filters.length === 1 ? filters[0]! : { AND: filters };
}

function viewOnly(companyId: string, view: LibraryView): Prisma.ImageWhereInput {
  if (view === 'deleted') {
    // Only finished photos: a deleted unfinished upload has no file to bring back.
    return { companyId, status: 'UPLOADED', deletedAt: { gte: restorableSince() } };
  }
  const base = { companyId, deletedAt: null };
  if (view === 'processing') {
    return { ...base, OR: [{ status: 'UPLOADING' }, { status: 'UPLOADED', processedAt: null }] };
  }
  if (view === 'attention') {
    return {
      ...base,
      OR: [
        { status: 'FAILED' },
        {
          status: 'UPLOADED',
          processedAt: { not: null },
          versions: { none: { kind: 'THUMBNAIL' } },
        },
      ],
    };
  }
  return base;
}

const ROW_VERSIONS = {
  versions: { where: { kind: { in: ['ORIGINAL', 'PREVIEW', 'THUMBNAIL'] } } },
  duplicateOf: { select: { id: true, originalFilename: true, deletedAt: true } },
  tags: { select: { tag: { select: { name: true } } } },
  project: { select: { id: true, name: true } },
} satisfies Prisma.ImageInclude;

function toRow(image: Prisma.ImageGetPayload<{ include: typeof ROW_VERSIONS }>): ImageRow {
  const version = (kind: 'ORIGINAL' | 'PREVIEW' | 'THUMBNAIL') =>
    image.versions.find((candidate) => candidate.kind === kind);
  return {
    id: image.id,
    originalFilename: image.originalFilename,
    kind: image.kind,
    status: image.status,
    bytes: Number(version('ORIGINAL')?.bytes ?? 0),
    createdAt: image.createdAt,
    deletedAt: image.deletedAt,
    width: image.width,
    height: image.height,
    takenAt: image.takenAt,
    sha256: version('ORIGINAL')?.sha256 ?? null,
    processedAt: image.processedAt,
    processingError: image.processingError,
    // A duplicate of a photo that was deleted since is no longer one.
    duplicateOf:
      image.duplicateOf && !image.duplicateOf.deletedAt
        ? { id: image.duplicateOf.id, originalFilename: image.duplicateOf.originalFilename }
        : null,
    tags: image.tags.map(({ tag }) => tag.name).sort((a, b) => a.localeCompare(b)),
    project: image.project,
    eventId: image.eventId,
    thumbnailKey: version('THUMBNAIL')?.storageKey ?? null,
    previewKey: version('PREVIEW')?.storageKey ?? null,
  };
}

/** What a delete did: how many photos, and which storage uploads are left to throw away. */
export interface DeleteResult {
  deleted: number;
  unfinished: { storageKey: string; uploadId: string }[];
}

export function createPrismaImageRepo(prisma: Db): ImageRepo {
  // Recently deleted is the one list that shows deleted photos. Its `where` keeps it to the restore window.
  const withDeleted = prisma.$withDeleted();
  const imagesFor = (view: LibraryView): PrismaClient['image'] =>
    (view === 'deleted' ? withDeleted.image : prisma.image) as unknown as PrismaClient['image'];

  return {
    async findProject(companyId, projectId) {
      return prisma.project.findFirst({
        where: { id: projectId, companyId, deletedAt: null },
        select: { id: true, name: true },
      });
    },

    async findEvent(companyId, projectId, eventId) {
      return prisma.event.findFirst({
        where: { id: eventId, projectId, companyId, deletedAt: null, project: { deletedAt: null } },
        select: { id: true, name: true },
      });
    },

    async createImage({ companyId, projectId, eventId = null, originalFilename, kind }) {
      const image = await prisma.image.create({
        data: { companyId, projectId, eventId, originalFilename, kind },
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

    async finishUpload(companyId, imageId, status, activity) {
      if (status === 'UPLOADED') {
        await prisma.$transaction(async (tx) => {
          const [image] = await tx.image.updateManyAndReturn({
            where: { id: imageId, companyId },
            data: { status },
            select: { projectId: true },
          });
          await tx.imageVersion.updateMany({
            where: { imageId, companyId },
            data: { uploadId: null },
          });
          if (!image) return;
          const actor = activity?.actorUserId ? { userId: activity.actorUserId } : null;
          if (activity) {
            await recordActivity(tx, {
              kind: 'photos.uploaded',
              companyId,
              projectId: image.projectId,
              actor,
              payload: {},
              groupKey: activity.batchId ? uploadBatchKey(activity.batchId, image.projectId) : null,
            });
          }
          // The photos are in.
          await advanceDelivery(tx, companyId, image.projectId, 'PHOTOS_IN', actor);
        });
        return;
      }
      await prisma.$transaction([
        prisma.image.updateMany({ where: { id: imageId, companyId }, data: { status } }),
        prisma.imageVersion.updateMany({
          where: { imageId, companyId },
          data: { uploadId: null },
        }),
      ]);
    },

    async list({ companyId, view, tag, projectId = null, eventId = null, after, limit }) {
      const where: Prisma.ImageWhereInput = after
        ? {
            AND: [
              viewWhere(companyId, view, tag, projectId, eventId),
              {
                OR: [
                  { createdAt: { lt: after.createdAt } },
                  { createdAt: after.createdAt, id: { lt: after.id } },
                ],
              },
            ],
          }
        : viewWhere(companyId, view, tag, projectId, eventId);
      // One more than asked, to know whether another page follows.
      const images = await imagesFor(view).findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        include: ROW_VERSIONS,
      });
      const page = images.slice(0, limit);
      const last = page.at(-1);
      return {
        rows: page.map(toRow),
        next: images.length > limit && last ? { createdAt: last.createdAt, id: last.id } : null,
      };
    },

    async findByIds(companyId, imageIds) {
      const images = await prisma.image.findMany({
        where: { id: { in: imageIds }, companyId, deletedAt: null },
        include: ROW_VERSIONS,
      });
      return images.map(toRow);
    },

    async counts(companyId, projectId = null, eventId = null) {
      const [all, processing, attention, deleted] = await Promise.all(
        (['all', 'processing', 'attention', 'deleted'] as const).map((view) =>
          imagesFor(view).count({ where: viewWhere(companyId, view, null, projectId, eventId) }),
        ),
      );
      return { all: all!, processing: processing!, attention: attention!, deleted: deleted! };
    },

    async storageUsed(companyId) {
      const total = await prisma.imageVersion.aggregate({
        where: { companyId, kind: 'ORIGINAL', image: { status: { not: 'FAILED' } } },
        _sum: { bytes: true },
      });
      return Number(total._sum.bytes ?? 0n);
    },

    async restoreImages(companyId, imageIds) {
      const result = await prisma.image.updateMany({
        where: { id: { in: imageIds }, ...viewWhere(companyId, 'deleted') },
        data: { deletedAt: null },
      });
      return result.count;
    },

    async deleteImages(companyId, imageIds) {
      return prisma.$transaction(async (tx) => {
        const where = { id: { in: imageIds }, companyId, deletedAt: null };
        const unfinished = await tx.imageVersion.findMany({
          where: {
            companyId,
            kind: 'ORIGINAL',
            uploadId: { not: null },
            image: { ...where, status: 'UPLOADING' },
          },
          select: { imageId: true, storageKey: true, uploadId: true },
        });
        const unfinishedIds = unfinished.map((version) => version.imageId);
        if (unfinishedIds.length > 0) {
          await tx.image.updateMany({
            where: { id: { in: unfinishedIds }, companyId },
            data: { status: 'FAILED' },
          });
          await tx.imageVersion.updateMany({
            where: { imageId: { in: unfinishedIds }, companyId },
            data: { uploadId: null },
          });
        }
        const result = await tx.image.updateMany({ where, data: { deletedAt: new Date() } });
        return {
          deleted: result.count,
          unfinished: unfinished.flatMap(({ storageKey, uploadId }) =>
            uploadId ? [{ storageKey, uploadId }] : [],
          ),
        };
      });
    },
    async listTags(companyId) {
      const tags = await prisma.tag.findMany({
        where: { companyId },
        select: {
          name: true,
          _count: { select: { images: { where: { image: { deletedAt: null } } } } },
        },
        orderBy: { name: 'asc' },
      });
      return tags.map((tag) => ({ name: tag.name, count: tag._count.images }));
    },

    async tagImages(companyId, imageIds, name) {
      return prisma.$transaction(async (tx) => {
        // "Ceremony" and "ceremony" are one tag: the first spelling is kept.
        const existing = await tx.tag.findFirst({
          where: { companyId, name: { equals: name, mode: 'insensitive' } },
        });
        const tag = existing ?? (await tx.tag.create({ data: { companyId, name } }));
        const images = await tx.image.findMany({
          where: { id: { in: imageIds }, companyId, deletedAt: null },
          select: { id: true },
        });
        const result = await tx.imageTag.createMany({
          data: images.map((image) => ({ imageId: image.id, tagId: tag.id, companyId })),
          skipDuplicates: true,
        });
        return result.count;
      });
    },

    async untagImages(companyId, imageIds, name) {
      return prisma.$transaction(async (tx) => {
        const tag = await tx.tag.findFirst({
          where: { companyId, name: { equals: name, mode: 'insensitive' } },
        });
        if (!tag) return 0;
        const result = await tx.imageTag.deleteMany({
          where: { tagId: tag.id, companyId, imageId: { in: imageIds } },
        });
        if ((await tx.imageTag.count({ where: { tagId: tag.id, companyId } })) === 0) {
          await tx.tag.deleteMany({ where: { id: tag.id, companyId } });
        }
        return result.count;
      });
    },
  };
}
