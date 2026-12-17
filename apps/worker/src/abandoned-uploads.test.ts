import { describe, expect, it } from 'vitest';
import {
  ABANDONED_AFTER_SECONDS,
  ABANDONED_PROBLEM,
  releaseAbandonedUploads,
  type AbandonedUpload,
  type AbandonedUploadsDeps,
} from './abandoned-uploads';

const A: AbandonedUpload = {
  companyId: 'co',
  imageId: 'img-a',
  storageKey: 'c/co/i/img-a/original.jpg',
  uploadId: 'u-a',
};
const B: AbandonedUpload = {
  companyId: 'co',
  imageId: 'img-b',
  storageKey: 'c/co/i/img-b/original.nef',
  uploadId: 'u-b',
};

function setup(
  options: {
    found?: AbandonedUpload[];
    finishedMeanwhile?: string[];
    abort?: AbandonedUploadsDeps['abort'];
  } = {},
) {
  const steps: string[] = [];
  const asked: { olderThanSeconds: number; limit: number }[] = [];
  const logged: string[] = [];
  const deps: AbandonedUploadsDeps = {
    repo: {
      listAbandoned: async (input) => {
        asked.push(input);
        return options.found ?? [A, B];
      },
      markAbandoned: async ({ imageId }, problem) => {
        if (options.finishedMeanwhile?.includes(imageId)) return false;
        steps.push(`mark ${imageId}: ${problem}`);
        return true;
      },
    },
    abort:
      options.abort ??
      (async (key, uploadId) => {
        steps.push(`abort ${key} ${uploadId}`);
      }),
    log: { error: (message, _error, fields) => logged.push(`${message} ${fields?.imageId}`) },
  };
  return { deps, steps, asked, logged };
}

describe('releaseAbandonedUploads', () => {
  it('looks for uploads older than a day by default', async () => {
    const { deps, asked } = setup({ found: [] });
    expect(await releaseAbandonedUploads(deps)).toBe(0);
    expect(asked).toEqual([{ olderThanSeconds: ABANDONED_AFTER_SECONDS, limit: 100 }]);
  });

  it('marks each upload as failed first, then throws its parts away', async () => {
    const { deps, steps } = setup();
    expect(await releaseAbandonedUploads(deps)).toBe(2);
    expect(steps).toEqual([
      `mark img-a: ${ABANDONED_PROBLEM}`,
      `abort ${A.storageKey} u-a`,
      `mark img-b: ${ABANDONED_PROBLEM}`,
      `abort ${B.storageKey} u-b`,
    ]);
  });

  it('leaves an upload alone when it finished in the meantime', async () => {
    const { deps, steps } = setup({ finishedMeanwhile: ['img-a'] });
    expect(await releaseAbandonedUploads(deps)).toBe(1);
    expect(steps.some((step) => step.includes('img-a'))).toBe(false);
  });

  it('keeps going when storage cannot abort one, and logs it', async () => {
    const { deps, logged } = setup({
      abort: async (_key, uploadId) => {
        if (uploadId === 'u-a') throw new Error('storage is down');
      },
    });
    expect(await releaseAbandonedUploads(deps)).toBe(2);
    expect(logged).toEqual(['could not abort an abandoned upload img-a']);
  });
});
