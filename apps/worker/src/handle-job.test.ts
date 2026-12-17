import { PROCESS_IMAGE_RETRY_LIMIT } from '@shotroom/shared';
import { describe, expect, it } from 'vitest';
import { GAVE_UP_PROBLEM, handleProcessImageJob, type JobHandlerDeps } from './handle-job';

const ID = '0198f0e0-0000-7000-8000-000000000001';
const STUDIO = '0198f0e0-0000-7000-8000-0000000000c0';

function setup(processImage: JobHandlerDeps['processImage'] = async () => 'processed') {
  const gaveUp: { companyId: string; imageId: string; problem: string }[] = [];
  const logged: string[] = [];
  const deps: JobHandlerDeps = {
    processImage,
    giveUp: async ({ companyId, imageId }, problem) => {
      gaveUp.push({ companyId, imageId, problem });
    },
    log: {
      info: (message, fields) => logged.push(`${message} ${fields?.imageId} ${fields?.companyId}`),
      error: (message) => logged.push(message),
    },
  };
  return { deps, gaveUp, logged };
}

const failing = async (): Promise<never> => {
  throw new Error('storage is down');
};

describe('handleProcessImageJob', () => {
  it('processes the photo named in the job', async () => {
    const { deps, gaveUp, logged } = setup();
    await handleProcessImageJob(deps, {
      id: 'j1',
      data: { companyId: STUDIO, imageId: ID },
      retryCount: 0,
    });
    // The studio is a field of every log line, next to the photo.
    expect(logged).toEqual([`photo processed ${ID} ${STUDIO}`]);
    expect(gaveUp).toEqual([]);
  });

  it('drops a job that does not name a photo, instead of retrying it for ever', async () => {
    const { deps, gaveUp } = setup(failing);
    await expect(
      handleProcessImageJob(deps, { id: 'j1', data: { imageId: 'nope' }, retryCount: 0 }),
    ).resolves.toBeUndefined();
    expect(gaveUp).toEqual([]);
  });

  it.each(Array.from({ length: PROCESS_IMAGE_RETRY_LIMIT }, (_, n) => n))(
    'lets the queue try again after failure number %i',
    async (retryCount) => {
      const { deps, gaveUp } = setup(failing);
      await expect(
        handleProcessImageJob(deps, {
          id: 'j1',
          data: { companyId: STUDIO, imageId: ID },
          retryCount,
        }),
      ).rejects.toThrow('storage is down');
      expect(gaveUp).toEqual([]);
    },
  );

  it('gives up after the last try: marks the photo finished, with a reason, and stops throwing', async () => {
    const { deps, gaveUp } = setup(failing);
    await handleProcessImageJob(deps, {
      id: 'j1',
      data: { companyId: STUDIO, imageId: ID },
      retryCount: PROCESS_IMAGE_RETRY_LIMIT,
    });
    expect(gaveUp).toEqual([{ companyId: STUDIO, imageId: ID, problem: GAVE_UP_PROBLEM }]);
  });

  it('drops a job that does not name its studio (queued before jobs carried one)', async () => {
    const processed: string[] = [];
    const { deps } = setup(async (ref) => {
      processed.push(ref.imageId);
      return 'processed';
    });
    await handleProcessImageJob(deps, { id: 'j1', data: { imageId: ID }, retryCount: 0 });
    expect(processed).toEqual([]);
  });
});
