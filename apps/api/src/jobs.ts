import { MAKE_COPY_QUEUE, PROCESS_IMAGE_QUEUE, PROCESS_LOGO_QUEUE } from '@shotroom/shared';

/** Hands work to the background worker. Kept small so tests can use a fake. */
export interface JobQueue {
  /** Asks the worker to make the copies of one uploaded photo and work out its SHA-256. */
  processImage(companyId: string, imageId: string): Promise<void>;
  /** Asks the worker to make a download copy of one photo. Asking twice queues it once. */
  makeCopy(
    companyId: string,
    imageId: string,
    kind: 'JPEG_COPY' | 'WEB_COPY' | 'GRID',
  ): Promise<void>;
  /** Asks the worker to resize an uploaded logo and set it on the studio's profile. */
  processLogo(companyId: string, uploadKey: string): Promise<void>;
}

/** The one part of pg-boss the API uses. */
export interface Sender {
  send(name: string, data: object, options: { singletonKey: string }): Promise<string | null>;
}

export function createJobQueue(boss: Sender): JobQueue {
  return {
    // Every job names its studio, so the worker loads its rows with the companyId (see jobs.ts in shared).
    async processImage(companyId, imageId) {
      // The key keeps a photo from being queued twice while it is already waiting.
      await boss.send(PROCESS_IMAGE_QUEUE, { companyId, imageId }, { singletonKey: imageId });
    },
    async makeCopy(companyId, imageId, kind) {
      await boss.send(
        MAKE_COPY_QUEUE,
        { companyId, imageId, kind },
        { singletonKey: `${imageId}:${kind}` },
      );
    },
    async processLogo(companyId, uploadKey) {
      await boss.send(PROCESS_LOGO_QUEUE, { companyId, uploadKey }, { singletonKey: companyId });
    },
  };
}
