import { PROCESS_IMAGE_QUEUE } from '@shotroom/shared';
import { describe, expect, it } from 'vitest';
import { createJobQueue } from './jobs';

describe('createJobQueue', () => {
  it('queues one job per photo, keyed by the photo so it is never waiting twice', async () => {
    const sent: unknown[][] = [];
    const jobs = createJobQueue({
      send: async (...args) => {
        sent.push(args);
        return 'job-1';
      },
    });
    await jobs.processImage('0198f0e0-0000-7000-8000-000000000001');
    expect(sent).toEqual([
      [
        PROCESS_IMAGE_QUEUE,
        { imageId: '0198f0e0-0000-7000-8000-000000000001' },
        { singletonKey: '0198f0e0-0000-7000-8000-000000000001' },
      ],
    ]);
  });
});
