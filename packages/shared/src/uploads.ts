import { z } from 'zod';
import { JPEG_EXTENSIONS, RAW_EXTENSIONS } from './image-files';

/** Every part except the last is exactly this size. S3 and R2 require at least 5 MiB per part. */
export const UPLOAD_PART_SIZE = 32 * 1024 * 1024;

/** The largest file accepted: about three times the biggest file a studio is expected to send. */
export const UPLOAD_MAX_FILE_BYTES = 1024 * 1024 * 1024;

/** File extensions that can be uploaded today. HEIC is not included yet. */
export const UPLOAD_EXTENSIONS = [...JPEG_EXTENSIONS, ...RAW_EXTENSIONS] as const;

export type UploadImageKind = 'RAW' | 'JPEG';

/** Decides the kind of a file from its name. Returns null when the file cannot be uploaded yet. */
export function uploadKindFromFilename(filename: string): UploadImageKind | null {
  const extension = uploadExtension(filename);
  if (extension === null) return null;
  return (JPEG_EXTENSIONS as readonly string[]).includes(extension) ? 'JPEG' : 'RAW';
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

export const createUploadRequestSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  bytes: z.number().int().positive().max(UPLOAD_MAX_FILE_BYTES),
});
export type CreateUploadRequest = z.infer<typeof createUploadRequestSchema>;

export const createUploadResponseSchema = z.object({
  imageId: z.string(),
  uploadId: z.string(),
  partSize: z.number().int().positive(),
  partCount: z.number().int().positive(),
});
export type CreateUploadResponse = z.infer<typeof createUploadResponseSchema>;

export const uploadedPartSchema = z.object({
  partNumber: z.number().int().min(1).max(10_000),
  etag: z.string().min(1),
});
export type UploadedPart = z.infer<typeof uploadedPartSchema>;

export const completeUploadRequestSchema = z.object({
  parts: z.array(uploadedPartSchema).min(1).max(10_000),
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
  kind: z.enum(['RAW', 'JPEG']),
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
});
export type ImageSummary = z.infer<typeof imageSummarySchema>;

export const imageListResponseSchema = z.object({ items: z.array(imageSummarySchema) });
export type ImageListResponse = z.infer<typeof imageListResponseSchema>;

/** The most photos one delete request may name. The web app sends larger selections in steps. */
export const DELETE_IMAGES_MAX = 500;

/**
 * Removes photos from the studio's library. Photos still uploading are left alone (cancel them
 * instead). Ids the studio does not own are ignored, so the answer never tells whether they exist.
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
