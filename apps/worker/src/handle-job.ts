import { PROCESS_IMAGE_RETRY_LIMIT, processImageJobSchema } from '@shotroom/shared';
import type { ProcessOutcome } from './process-image';

/** What a person sees when the worker gave up. The details are in the worker's log. */
export const GAVE_UP_PROBLEM =
  'Thumbnails could not be made after several tries. The original is safe. Contact support if this keeps happening.';

export interface JobHandlerDeps {
  processImage(imageId: string): Promise<ProcessOutcome>;
  giveUp(imageId: string, problem: string): Promise<void>;
  log: {
    info(message: string, fields?: Record<string, unknown>): void;
    error(message: string, error?: unknown, fields?: Record<string, unknown>): void;
  };
}

/** The part of a queue job the handler looks at. */
export interface JobLike {
  id: string;
  data: unknown;
  /** 0 on the first try, 1 on the first retry, and so on. */
  retryCount: number;
}

/**
 * Runs one job. Throwing tells the queue to try again later. After the last try the worker stops
 * throwing and marks the photo as finished without copies, so it is not picked up again for ever.
 */
export async function handleProcessImageJob(deps: JobHandlerDeps, job: JobLike): Promise<void> {
  const parsed = processImageJobSchema.safeParse(job.data);
  if (!parsed.success) {
    deps.log.error('dropping job: it has no valid photo id', undefined, { jobId: job.id });
    return;
  }
  const { imageId } = parsed.data;
  try {
    const outcome = await deps.processImage(imageId);
    deps.log.info(`photo ${outcome}`, { imageId, jobId: job.id });
  } catch (error) {
    deps.log.error('could not process photo', error, {
      imageId,
      jobId: job.id,
      attempt: job.retryCount + 1,
    });
    if (job.retryCount < PROCESS_IMAGE_RETRY_LIMIT) throw error;
    await deps.giveUp(imageId, GAVE_UP_PROBLEM);
  }
}
