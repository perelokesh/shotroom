import { z } from 'zod';

/** The queue the worker reads. One job per uploaded photo. */
export const PROCESS_IMAGE_QUEUE = 'process-image';

/** A failed job is tried again this many times, with growing pauses, before the worker gives up. */
export const PROCESS_IMAGE_RETRY_LIMIT = 4;

/**
 * How the queue is created. The API and the worker both create it (whoever starts first wins),
 * so the settings live here. `short` keeps at most one waiting job per photo.
 */
export const PROCESS_IMAGE_QUEUE_OPTIONS = {
  policy: 'short',
  retryLimit: PROCESS_IMAGE_RETRY_LIMIT,
  retryDelay: 30,
  retryBackoff: true,
  /** A job that runs longer than this is treated as lost and tried again. A 1 GiB file fits easily. */
  expireInSeconds: 15 * 60,
} as const;

/**
 * Every job names its studio. The worker loads the photo by its id and this companyId together, so
 * a job can never touch another studio's rows.
 */
export const processImageJobSchema = z.object({
  companyId: z.string().uuid(),
  imageId: z.string().uuid(),
});
export type ProcessImageJob = z.infer<typeof processImageJobSchema>;

/** The longest side of the two copies the worker makes, in pixels. Smaller originals are not enlarged. */
export const PREVIEW_MAX_EDGE = 2048;
export const THUMBNAIL_MAX_EDGE = 480;
/**
 * The grid image of the client gallery: sharp in a column up to about 360 px wide on a 2x screen
 * (a portrait is 720 px wide), and a fraction of the preview's weight.
 */
export const GRID_MAX_EDGE = 1080;
export const GRID_QUALITY = 82;

/**
 * The queue for download copies. A copy is made the first time someone asks for it, then kept.
 * One job per photo and kind of copy.
 */
export const MAKE_COPY_QUEUE = 'make-copy';

export const MAKE_COPY_QUEUE_OPTIONS = { ...PROCESS_IMAGE_QUEUE_OPTIONS } as const;

export const makeCopyJobSchema = z.object({
  companyId: z.string().uuid(),
  imageId: z.string().uuid(),
  kind: z.enum(['JPEG_COPY', 'WEB_COPY', 'GRID']),
});
export type MakeCopyJob = z.infer<typeof makeCopyJobSchema>;

/** JPEG quality of the full-size download copy. High enough that a print shows no difference. */
export const JPEG_COPY_QUALITY = 90;
/** Longest side and JPEG quality of the web copy. */
export const WEB_COPY_MAX_EDGE = 3200;
export const WEB_COPY_QUALITY = 85;

/**
 * The queue for studio logos. The browser uploads the file to brand/{companyId}/…; the worker makes
 * a WebP of at most LOGO_MAX_EDGE pixels and sets the profile's logoKey.
 */
export const PROCESS_LOGO_QUEUE = 'process-logo';
export const PROCESS_LOGO_QUEUE_OPTIONS = { ...PROCESS_IMAGE_QUEUE_OPTIONS } as const;

export const processLogoJobSchema = z.object({
  companyId: z.string().uuid(),
  uploadKey: z.string().min(1),
});
export type ProcessLogoJob = z.infer<typeof processLogoJobSchema>;

/** Where a studio's brand files live. The worker and the API both check keys against it. */
export function brandPrefix(companyId: string): string {
  return `brand/${companyId}/`;
}
