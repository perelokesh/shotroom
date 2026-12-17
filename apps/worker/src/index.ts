import { loadEnv } from '@shotroom/config';
import { createPrismaClient } from '@shotroom/db';
import {
  MAKE_COPY_QUEUE,
  MAKE_COPY_QUEUE_OPTIONS,
  PROCESS_IMAGE_QUEUE,
  PROCESS_IMAGE_QUEUE_OPTIONS,
  PROCESS_LOGO_QUEUE,
  PROCESS_LOGO_QUEUE_OPTIONS,
  makeCopyJobSchema,
  processLogoJobSchema,
} from '@shotroom/shared';
import {
  createStorageClient,
  createUploadStorage,
  deleteObject,
  downloadToFile,
  putObject,
} from '@shotroom/storage';
import { PgBoss } from 'pg-boss';
import { pino } from 'pino';
import { releaseAbandonedUploads } from './abandoned-uploads';
import { handleProcessImageJob } from './handle-job';
import { createImageReader } from './imaging/reader';
import { processImage } from './process-image';
import { makeCopy } from './make-copy';
import { processLogo } from './process-logo';
import { purgeDeletedPhotos } from './purge-deleted';
import {
  createPrismaAbandonedUploadsRepo,
  createPrismaCopyRepo,
  createPrismaLogoRepo,
  createPrismaProcessingRepo,
  createPrismaPurgeRepo,
} from './repo';

/** How often the worker looks for uploaded photos that never got a job (for example, the API was down). */
const SWEEP_EVERY_SECONDS = 60;
/** A photo must have waited this long before the sweep picks it up, so it does not race the API's own job. */
const SWEEP_AFTER_SECONDS = 5 * 60;
/** How often photos deleted more than 30 days ago are removed for good. */
const PURGE_EVERY_SECONDS = 60 * 60;

const env = loadEnv();
// The same JSON lines as the API, so one photo can be followed by its imageId from upload to copies.
const logger = pino({
  name: 'worker',
  level: env.NODE_ENV === 'production' ? 'info' : 'debug',
});
const prisma = createPrismaClient(env.DATABASE_URL);
const storage = createStorageClient({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  accessKeyId: env.S3_ACCESS_KEY_ID,
  secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
});
const repo = createPrismaProcessingRepo(prisma);
const abandonedUploads = createPrismaAbandonedUploadsRepo(prisma);
// The worker never signs addresses for a browser, so the same client signs and talks to storage.
const uploadStorage = createUploadStorage({
  client: storage,
  signingClient: storage,
  bucket: env.S3_BUCKET,
});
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
boss.on('error', (error) => logger.error({ err: error }, 'queue error'));

await boss.start();
await boss.createQueue(PROCESS_IMAGE_QUEUE, PROCESS_IMAGE_QUEUE_OPTIONS);
await boss.createQueue(MAKE_COPY_QUEUE, MAKE_COPY_QUEUE_OPTIONS);
await boss.createQueue(PROCESS_LOGO_QUEUE, PROCESS_LOGO_QUEUE_OPTIONS);

const log = {
  info: (message: string, fields: Record<string, unknown> = {}) => logger.info(fields, message),
  error: (message: string, error?: unknown, fields: Record<string, unknown> = {}) =>
    logger.error({ ...fields, err: error }, message),
};

await boss.work(PROCESS_IMAGE_QUEUE, { localConcurrency: 2 }, async ([job]) => {
  if (!job) return;
  await handleProcessImageJob(
    {
      processImage: (ref) => processImage(deps, ref),
      giveUp: (ref, problem) => repo.giveUp(ref, problem),
      log,
    },
    job,
  );
});

// Download copies: one at a time, since a full-size copy of a big RAW preview takes memory.
// A throw tells the queue to try again later, with growing pauses.
const copyDeps = { ...deps, repo: createPrismaCopyRepo(prisma) };
await boss.work(MAKE_COPY_QUEUE, { localConcurrency: 1 }, async ([job]) => {
  if (!job) return;
  const parsed = makeCopyJobSchema.safeParse(job.data);
  if (!parsed.success) {
    log.error('dropping copy job: it has no valid studio, photo and kind', undefined, {
      jobId: job.id,
    });
    return;
  }
  const { companyId, imageId, kind } = parsed.data;
  const outcome = await makeCopy(copyDeps, { companyId, imageId }, kind);
  log.info(`copy ${outcome}`, { companyId, imageId, kind, jobId: job.id });
});

// Studio logos: resized to a small WebP. The job names its studio; the logo repo loads with it.
const logoDeps = {
  repo: createPrismaLogoRepo(prisma),
  files: { ...deps.files, remove: (key: string) => deleteObject(storage, env.S3_BUCKET, key) },
};
await boss.work(PROCESS_LOGO_QUEUE, { localConcurrency: 1 }, async ([job]) => {
  if (!job) return;
  const parsed = processLogoJobSchema.safeParse(job.data);
  if (!parsed.success) {
    log.error('dropping logo job: it has no valid studio and file', undefined, { jobId: job.id });
    return;
  }
  const outcome = await processLogo(logoDeps, parsed.data);
  log.info(`logo ${outcome}`, { companyId: parsed.data.companyId, jobId: job.id });
});

/**
 * Queues every uploaded photo that still has no copies (photos already queued are not queued twice),
 * and releases uploads nobody finished.
 */
async function sweep() {
  try {
    const ids = await repo.listWaiting({ olderThanSeconds: SWEEP_AFTER_SECONDS, limit: 200 });
    for (const { companyId, imageId } of ids) {
      await boss.send(PROCESS_IMAGE_QUEUE, { companyId, imageId }, { singletonKey: imageId });
    }
    if (ids.length > 0) log.info('sweep queued waiting photos', { count: ids.length });
  } catch (error) {
    log.error('sweep failed', error);
  }
  try {
    const released = await releaseAbandonedUploads({
      repo: abandonedUploads,
      abort: (key, uploadId) => uploadStorage.abort(key, uploadId),
      log,
    });
    if (released > 0) log.info('released abandoned uploads', { count: released });
  } catch (error) {
    log.error('abandoned-upload sweep failed', error);
  }
}
void sweep();
const sweeper = setInterval(() => void sweep(), SWEEP_EVERY_SECONDS * 1000);

const purgeRepo = createPrismaPurgeRepo(prisma);
async function purge() {
  try {
    const purged = await purgeDeletedPhotos({
      repo: purgeRepo,
      deleteFile: (key) => deleteObject(storage, env.S3_BUCKET, key),
      log,
    });
    if (purged > 0) log.info('removed photos deleted more than 30 days ago', { count: purged });
  } catch (error) {
    log.error('purge of deleted photos failed', error);
  }
}
void purge();
const purger = setInterval(() => void purge(), PURGE_EVERY_SECONDS * 1000);

log.info('ready, waiting for photos to process');

async function shutdown(signal: string) {
  log.info('stopping', { signal });
  clearInterval(sweeper);
  clearInterval(purger);
  await boss.stop({ graceful: true, timeout: 30_000 });
  await reader.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
