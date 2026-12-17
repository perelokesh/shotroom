import { PROCESS_IMAGE_RETRY_LIMIT, processImageJobSchema } from '@shotroom/shared';
import type { ImageRef, ProcessOutcome } from './process-image';

/** What a person sees when the worker gave up. The details are in the worker's log. */
export const GAVE_UP_PROBLEM =
  'Thumbnails could not be made after several tries. The original is safe. Contact support if this keeps happening.';

export interface JobHandlerDeps {
  processImage(ref: ImageRef): Promise<ProcessOutcome>;
  giveUp(ref: ImageRef, problem: string): Promise<void>;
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
    // Jobs queued before they carried a companyId are dropped too; the sweep queues those photos again.
    deps.log.error('dropping job: it has no valid studio and photo id', undefined, {
      jobId: job.id,
    });
    return;
  }
  const ref = parsed.data;
  const fields = { companyId: ref.companyId, imageId: ref.imageId, jobId: job.id };
  try {
    const outcome = await deps.processImage(ref);
    deps.log.info(`photo ${outcome}`, fields);
  } catch (error) {
    deps.log.error('could not process photo', error, { ...fields, attempt: job.retryCount + 1 });
    if (job.retryCount < PROCESS_IMAGE_RETRY_LIMIT) throw error;
    await deps.giveUp(ref, GAVE_UP_PROBLEM);
  }
}
