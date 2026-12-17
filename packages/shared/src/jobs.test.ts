import { describe, expect, it } from 'vitest';
import {
  PROCESS_IMAGE_QUEUE_OPTIONS,
  PROCESS_IMAGE_RETRY_LIMIT,
  PREVIEW_MAX_EDGE,
  THUMBNAIL_MAX_EDGE,
  processImageJobSchema,
} from './jobs';

describe('process-image job', () => {
  it('names one photo and its studio, so the worker loads it scoped to that studio', () => {
    const id = '0198f0e0-0000-7000-8000-000000000001';
    const companyId = '0198f0e0-0000-7000-8000-0000000000c0';
    expect(processImageJobSchema.parse({ companyId, imageId: id })).toEqual({
      companyId,
      imageId: id,
    });
    expect(processImageJobSchema.safeParse({ imageId: id }).success).toBe(false);
    expect(processImageJobSchema.safeParse({ companyId, imageId: 'not-an-id' }).success).toBe(
      false,
    );
    expect(processImageJobSchema.safeParse({}).success).toBe(false);
  });

  it('is retried a few times, and the queue and the worker agree on how many', () => {
    expect(PROCESS_IMAGE_QUEUE_OPTIONS.retryLimit).toBe(PROCESS_IMAGE_RETRY_LIMIT);
    expect(PROCESS_IMAGE_RETRY_LIMIT).toBeGreaterThan(0);
  });

  it('makes the thumbnail smaller than the preview', () => {
    expect(THUMBNAIL_MAX_EDGE).toBeLessThan(PREVIEW_MAX_EDGE);
  });
});
