import { loadEnv } from '@shotroom/config';
import { createPrismaClient } from '@shotroom/db';
import { PROCESS_IMAGE_QUEUE, PROCESS_IMAGE_QUEUE_OPTIONS } from '@shotroom/shared';
import { createStorageClient, downloadToFile, putObject } from '@shotroom/storage';
import { PgBoss } from 'pg-boss';
import { handleProcessImageJob } from './handle-job';
import { createImageReader } from './imaging/reader';
import { processImage } from './process-image';
import { createPrismaProcessingRepo } from './repo';

/** How often the worker looks for uploaded photos that never got a job (for example, the API was down). */
const SWEEP_EVERY_SECONDS = 60;
/** A photo must have waited this long before the sweep picks it up, so it does not race the API's own job. */
const SWEEP_AFTER_SECONDS = 5 * 60;

const env = loadEnv();
const prisma = createPrismaClient(env.DATABASE_URL);
const storage = createStorageClient({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  accessKeyId: env.S3_ACCESS_KEY_ID,
  secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
});
const repo = createPrismaProcessingRepo(prisma);
const reader = createImageReader();
const deps = {
  repo,
  reader,
  files: {
    download: (key: string, path: string) => downloadToFile(storage, env.S3_BUCKET, key, path),
    put: (key: string, body: Buffer, contentType: string) =>
      putObject(storage, env.S3_BUCKET, key, body, contentType),
  },
};

const boss = new PgBoss(env.DATABASE_URL);
boss.on('error', (error) => console.error('[worker] queue error', error));

await boss.start();
await boss.createQueue(PROCESS_IMAGE_QUEUE, PROCESS_IMAGE_QUEUE_OPTIONS);

const log = {
  info: (message: string) => console.log(`[worker] ${message}`),
  error: (message: string, error?: unknown) => console.error(`[worker] ${message}`, error ?? ''),
};

await boss.work(PROCESS_IMAGE_QUEUE, { localConcurrency: 2 }, async ([job]) => {
  if (!job) return;
  await handleProcessImageJob(
    {
      processImage: (imageId) => processImage(deps, imageId),
      giveUp: (imageId, problem) => repo.giveUp(imageId, problem),
      log,
    },
    job,
  );
});

/** Queues every uploaded photo that still has no copies. Photos already queued are not queued twice. */
async function sweep() {
  try {
    const ids = await repo.listWaiting({ olderThanSeconds: SWEEP_AFTER_SECONDS, limit: 200 });
    for (const imageId of ids) {
      await boss.send(PROCESS_IMAGE_QUEUE, { imageId }, { singletonKey: imageId });
    }
    if (ids.length > 0) console.log(`[worker] sweep queued ${ids.length} waiting photo(s)`);
  } catch (error) {
    console.error('[worker] sweep failed', error);
  }
}
void sweep();
const sweeper = setInterval(() => void sweep(), SWEEP_EVERY_SECONDS * 1000);

console.log('[worker] ready, waiting for photos to process');

async function shutdown(signal: string) {
  console.log(`[worker] ${signal} received, stopping`);
  clearInterval(sweeper);
  await boss.stop({ graceful: true, timeout: 30_000 });
  await reader.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
