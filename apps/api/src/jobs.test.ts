import { MAKE_COPY_QUEUE, PROCESS_IMAGE_QUEUE, PROCESS_LOGO_QUEUE } from '@shotroom/shared';
import { describe, expect, it } from 'vitest';
import { createJobQueue } from './jobs';

/** Every job names its studio. */
const STUDIO = '0198f0e0-0000-7000-8000-0000000000c0';

describe('createJobQueue', () => {
  it('queues one job per photo, keyed by the photo so it is never waiting twice', async () => {
    const sent: unknown[][] = [];
    const jobs = createJobQueue({
      send: async (...args) => {
        sent.push(args);
        return 'job-1';
      },
    });
    await jobs.processImage(STUDIO, '0198f0e0-0000-7000-8000-000000000001');
    expect(sent).toEqual([
      [
        PROCESS_IMAGE_QUEUE,
        { companyId: STUDIO, imageId: '0198f0e0-0000-7000-8000-000000000001' },
        { singletonKey: '0198f0e0-0000-7000-8000-000000000001' },
      ],
    ]);
  });

  it('queues a download copy once per photo and kind', async () => {
    const sent: unknown[][] = [];
    const jobs = createJobQueue({
      send: async (...args) => {
        sent.push(args);
        return 'job-2';
      },
    });
    const id = '0198f0e0-0000-7000-8000-000000000001';
    await jobs.makeCopy(STUDIO, id, 'WEB_COPY');
    expect(sent).toEqual([
      [
        MAKE_COPY_QUEUE,
        { companyId: STUDIO, imageId: id, kind: 'WEB_COPY' },
        { singletonKey: `${id}:WEB_COPY` },
      ],
    ]);
  });

  it('queues a logo with its studio, once per studio at a time', async () => {
    const sent: unknown[][] = [];
    const jobs = createJobQueue({
      send: async (...args) => {
        sent.push(args);
        return 'job-3';
      },
    });
    await jobs.processLogo(STUDIO, `brand/${STUDIO}/upload-1.png`);
    expect(sent).toEqual([
      [
        PROCESS_LOGO_QUEUE,
        { companyId: STUDIO, uploadKey: `brand/${STUDIO}/upload-1.png` },
        { singletonKey: STUDIO },
      ],
    ]);
  });
});
