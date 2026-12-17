// One-time setup for local storage: allows the web app to send files straight to the bucket, and
// has storage throw away the parts of uploads nobody finished.
// Run it once after the storage container is created (and again after `pnpm services:reset`).
import { loadEnv } from '@shotroom/config';
import {
  ABORT_UNFINISHED_UPLOADS_AFTER_DAYS,
  assertBucketReachable,
  createStorageClient,
  ensureBucketCors,
  ensureBucketLifecycle,
} from '../src/index';

const env = loadEnv();
const client = createStorageClient({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  accessKeyId: env.S3_ACCESS_KEY_ID,
  secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
});

try {
  await assertBucketReachable(client, env.S3_BUCKET);
  console.log(`Bucket "${env.S3_BUCKET}" is reachable.`);
  // Uploads (photos, logos) are made from the studio's admin screens, at the main address. Studio
  // addresses (wildcard entries) only show galleries, so they are not allowed to upload.
  const [webOrigin] = env.WEB_ORIGIN;
  await ensureBucketCors(client, env.S3_BUCKET, [webOrigin]);
  console.log(`Browser uploads are allowed from ${webOrigin}.`);
  await ensureBucketLifecycle(client, env.S3_BUCKET);
  console.log(
    `Unfinished uploads are thrown away after ${ABORT_UNFINISHED_UPLOADS_AFTER_DAYS} days.`,
  );
} catch (error) {
  console.error('Storage setup failed:', error instanceof Error ? error.message : error);
  console.error('Is the storage container running? Try: pnpm services:up');
  process.exitCode = 1;
} finally {
  client.destroy();
}
