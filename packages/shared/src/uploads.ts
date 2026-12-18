import { z } from 'zod';
import {
  JPEG_EXTENSIONS,
  PHONE_FORMAT_EXTENSIONS,
  PHONE_FORMAT_REFUSAL,
  RAW_EXTENSIONS,
} from './image-files';

/** Every part except the last is exactly this size. S3 and R2 require at least 5 MiB per part. */
export const UPLOAD_PART_SIZE = 32 * 1024 * 1024;

/** The largest file accepted: about three times the biggest file a studio is expected to send. */
export const UPLOAD_MAX_FILE_BYTES = 1024 * 1024 * 1024;

/** File extensions that can be uploaded: JPEG and RAW only (ADR 0019). */
export const UPLOAD_EXTENSIONS = [...JPEG_EXTENSIONS, ...RAW_EXTENSIONS] as const;

export const imageKindSchema = z.enum(['RAW', 'JPEG']);
export type UploadImageKind = z.infer<typeof imageKindSchema>;

/** Decides the kind of a file from its name. Returns null when the file cannot be uploaded. */
export function uploadKindFromFilename(filename: string): UploadImageKind | null {
  const extension = uploadExtension(filename);
  if (extension === null) return null;
  if ((JPEG_EXTENSIONS as readonly string[]).includes(extension)) return 'JPEG';
  return 'RAW';
}

/**
 * Why a file cannot be uploaded, in a sentence, or null when it can (as far as its name goes). The
 * web app shows it before sending anything; the API answers with the same words.
 */
export function uploadRefusal(filename: string): string | null {
  if (uploadKindFromFilename(filename)) return null;
  const dot = filename.lastIndexOf('.');
  const extension = dot < 0 ? '' : filename.slice(dot + 1).toLowerCase();
  if ((PHONE_FORMAT_EXTENSIONS as readonly string[]).includes(extension)) {
    return PHONE_FORMAT_REFUSAL;
  }
  return `This file type is not supported. Upload JPEG or RAW files (${UPLOAD_EXTENSIONS_LABEL}).`;
}

/** The lower-case extension of an uploadable file, or null. */
export function uploadExtension(filename: string): string | null {
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return null;
  const extension = filename.slice(dot + 1).toLowerCase();
  return (UPLOAD_EXTENSIONS as readonly string[]).includes(extension) ? extension : null;
}

/** How many parts a file of this size is sent in. */
export function partCountForSize(bytes: number): number {
  return Math.max(1, Math.ceil(bytes / UPLOAD_PART_SIZE));
}

/** Plain-language list for messages, for example ".jpg, .jpeg, .cr2". */
export const UPLOAD_EXTENSIONS_LABEL = UPLOAD_EXTENSIONS.map((extension) => `.${extension}`).join(
  ', ',
);

/** An MD5 checksum in base64, as the Content-MD5 header carries it. */
export const md5Schema = z.string().regex(/^[A-Za-z0-9+/]{22}==$/);

export const createUploadRequestSchema = z.object({
  /** The project the photo belongs to. Every photo belongs to one. */
  projectId: z.uuid(),
  /** Optional: an event of that project the photo is filed under, such as the Haldi. */
  eventId: z.uuid().optional(),
  filename: z.string().trim().min(1).max(255),
  bytes: z.number().int().positive().max(UPLOAD_MAX_FILE_BYTES),
  /**
   * For a file sent in one part: its MD5. The answer then carries the part's address, which saves
   * a request for each of the hundreds of small files of a shoot.
   */
  firstPartMd5: md5Schema.optional(),
});
export type CreateUploadRequest = z.infer<typeof createUploadRequestSchema>;

export const createUploadResponseSchema = z.object({
  imageId: z.string(),
  uploadId: z.string(),
  partSize: z.number().int().positive(),
  partCount: z.number().int().positive(),
  /** Where to send part 1, when `firstPartMd5` was given for a one-part file. */
  firstPartUrl: z.string().url().optional(),
});
export type CreateUploadResponse = z.infer<typeof createUploadResponseSchema>;

export const uploadedPartSchema = z.object({
  partNumber: z.number().int().min(1).max(10_000),
  etag: z.string().min(1),
});
export type UploadedPart = z.infer<typeof uploadedPartSchema>;

export const completeUploadRequestSchema = z.object({
  parts: z.array(uploadedPartSchema).min(1).max(10_000),
  /**
   * A random id the browser makes for each batch of files it sends together. Files of one batch into
   * one project are one line of the activity log. Left out: the file is a line of its own.
   */
  batchId: z.uuid().optional(),
});
export type CompleteUploadRequest = z.infer<typeof completeUploadRequestSchema>;

export const imageStatusSchema = z.enum(['UPLOADING', 'UPLOADED', 'FAILED']);

/**
 * Where the preview and thumbnail of a photo stand.
 * PENDING: the worker has not finished yet. READY: both copies exist. UNAVAILABLE: the worker
 * finished but could not make them (see `problem`); the original is still safe.
 */
export const previewStateSchema = z.enum(['PENDING', 'READY', 'UNAVAILABLE']);
export type PreviewState = z.infer<typeof previewStateSchema>;

/**
 * One row of the image list. `bytes` is a plain number: a single file is at most 1 GiB.
 * The two addresses are temporary (about an hour) and only exist when the copies do.
 */
export const imageSummarySchema = z.object({
  id: z.string(),
  originalFilename: z.string(),
  kind: imageKindSchema,
  status: imageStatusSchema,
  bytes: z.number().int().nonnegative(),
  createdAt: z.string(),
  previewState: previewStateSchema,
  /** Pixels, as the photo is meant to be seen (turned upright). Null until the worker has read it. */
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  /** The camera's clock when the photo was taken, as written, without a time zone. */
  takenAt: z.string().nullable(),
  /** SHA-256 of the original file, in hex. Null until the worker has read it. */
  sha256: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  previewUrl: z.string().nullable(),
  /** A sentence a person can read, when the copies could not be made. */
  problem: z.string().nullable(),
  /** An earlier photo of the studio with exactly the same file, when this is a second upload of it. */
  duplicateOf: z.object({ id: z.string(), originalFilename: z.string() }).nullable(),
  /** The studio's tags on this photo, in alphabetical order. */
  tags: z.array(z.string()),
  /** The project the photo belongs to. */
  project: z.object({ id: z.string(), name: z.string() }),
  /** The event of that project it was taken at, or null when not sorted yet. */
  eventId: z.string().nullable(),
});
export type ImageSummary = z.infer<typeof imageSummarySchema>;

/** Photos per page of the library. */
export const IMAGE_PAGE_SIZE = 120;
/** A deleted photo can be restored for this many days. After that its files are removed for good. */
export const DELETED_KEPT_DAYS = 30;

/** The library's filters. `deleted` is Recently deleted. */
export const libraryViewSchema = z.enum(['all', 'processing', 'attention', 'deleted']);
export type LibraryView = z.infer<typeof libraryViewSchema>;

export const libraryCountsSchema = z.object({
  all: z.number().int().nonnegative(),
  processing: z.number().int().nonnegative(),
  attention: z.number().int().nonnegative(),
  deleted: z.number().int().nonnegative(),
});
export type LibraryCounts = z.infer<typeof libraryCountsSchema>;

/**
 * One page of the library, newest first. `nextCursor` asks for the page after it; null at the end.
 * `counts` are over the whole library, not this page.
 */
export const imageListResponseSchema = z.object({
  items: z.array(imageSummarySchema.extend({ deletedAt: z.string().nullable() })),
  nextCursor: z.string().nullable(),
  counts: libraryCountsSchema,
});
export type ImageListResponse = z.infer<typeof imageListResponseSchema>;
export type LibraryPhoto = ImageListResponse['items'][number];

/** The most photos one move may name. The web app sends larger selections in steps. */
export const MOVE_IMAGES_MAX = 500;

/**
 * Moves photos to another project. Their event is cleared, unless `eventId` names an event of that
 * project. A photo in a share link of its project cannot leave it (the answer is 409 and names the
 * links). Ids the studio does not own are ignored.
 */
export const moveImagesRequestSchema = z.object({
  imageIds: z.array(z.uuid()).min(1).max(MOVE_IMAGES_MAX),
  projectId: z.uuid(),
  eventId: z.uuid().nullable().optional(),
});
export type MoveImagesRequest = z.infer<typeof moveImagesRequestSchema>;
export const moveImagesResponseSchema = z.object({ moved: z.number().int().nonnegative() });
export type MoveImagesResponse = z.infer<typeof moveImagesResponseSchema>;

/** The most photos one look-up by id may name (used to follow photos the worker is preparing). */
export const IMAGE_LOOKUP_MAX = 100;

/** A tag: a word or two, such as "ceremony" or "first look". Stored as typed, matched without case. */
export const tagNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .transform((name) => name.replace(/\s+/g, ' '));

export const tagImagesRequestSchema = z.object({
  imageIds: z.array(z.string().uuid()).min(1).max(500),
  name: tagNameSchema,
});
export type TagImagesRequest = z.input<typeof tagImagesRequestSchema>;

export const tagListResponseSchema = z.object({
  tags: z.array(z.object({ name: z.string(), count: z.number().int().nonnegative() })),
});
export type TagListResponse = z.infer<typeof tagListResponseSchema>;

export const tagImagesResponseSchema = z.object({ changed: z.number().int().nonnegative() });
export type TagImagesResponse = z.infer<typeof tagImagesResponseSchema>;

export const restoreImagesResponseSchema = z.object({ restored: z.number().int().nonnegative() });
export type RestoreImagesResponse = z.infer<typeof restoreImagesResponseSchema>;

/** The most photos one delete request may name. The web app sends larger selections in steps. */
export const DELETE_IMAGES_MAX = 500;

/**
 * Removes photos from the studio's library. An unfinished upload (for example, one whose tab was
 * closed) is stopped and its parts are freed. Ids the studio does not own are ignored, so the answer
 * never tells whether they exist.
 */
export const deleteImagesRequestSchema = z.object({
  imageIds: z.array(z.string().uuid()).min(1).max(DELETE_IMAGES_MAX),
});
export type DeleteImagesRequest = z.infer<typeof deleteImagesRequestSchema>;

export const deleteImagesResponseSchema = z.object({ deleted: z.number().int().nonnegative() });
export type DeleteImagesResponse = z.infer<typeof deleteImagesResponseSchema>;

export const signPartResponseSchema = z.object({ url: z.string().url() });
export type SignPartResponse = z.infer<typeof signPartResponseSchema>;

export const listPartsResponseSchema = z.object({
  parts: z.array(
    z.object({ partNumber: z.number().int(), etag: z.string(), size: z.number().int() }),
  ),
});
export type ListPartsResponse = z.infer<typeof listPartsResponseSchema>;

export const apiErrorSchema = z.object({ error: z.string() });
export type ApiError = z.infer<typeof apiErrorSchema>;
