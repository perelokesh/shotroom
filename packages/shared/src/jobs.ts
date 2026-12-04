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

export const processImageJobSchema = z.object({ imageId: z.string().uuid() });
export type ProcessImageJob = z.infer<typeof processImageJobSchema>;

/** The longest side of the two copies the worker makes, in pixels. Smaller originals are not enlarged. */
export const PREVIEW_MAX_EDGE = 2048;
export const THUMBNAIL_MAX_EDGE = 480;
