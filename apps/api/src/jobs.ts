import { PROCESS_IMAGE_QUEUE } from '@shotroom/shared';

/** Hands work to the background worker. Kept small so tests can use a fake. */
export interface JobQueue {
  /** Asks the worker to make the copies of one uploaded photo and work out its SHA-256. */
  processImage(imageId: string): Promise<void>;
}

/** The one part of pg-boss the API uses. */
export interface Sender {
  send(name: string, data: object, options: { singletonKey: string }): Promise<string | null>;
}

export function createJobQueue(boss: Sender): JobQueue {
  return {
    async processImage(imageId) {
      // The key keeps a photo from being queued twice while it is already waiting.
      await boss.send(PROCESS_IMAGE_QUEUE, { imageId }, { singletonKey: imageId });
    },
  };
}
