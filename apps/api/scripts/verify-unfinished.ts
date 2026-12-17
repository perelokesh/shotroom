// Proves that uploads nobody finished do not get stuck, through the real API, database and storage.
//   pnpm verify:unfinished
// The API and the worker must be running (pnpm dev starts both). Takes up to about a minute and a half,
// because it waits for the worker's next sweep. Leaves one throwaway test user and studio, and two
// failed uploads (one deleted), in your local database.
import { loadEnv } from '@shotroom/config';
import { createPrismaClient } from '@shotroom/db';
import type { ImageSummary } from '@shotroom/shared';
import { createStorageClient, createUploadStorage } from '@shotroom/storage';
import { md5 } from './upload-small';
import { makeProject, signUpWithStudio, type Client } from './signed-in-client';

const env = loadEnv();
const api = `http://localhost:${env.API_PORT}`;
const prisma = createPrismaClient(env.DATABASE_URL).$unscoped(
  'verify script: inspects rows of the studios it made, from outside the API',
);
const client = createStorageClient({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  accessKeyId: env.S3_ACCESS_KEY_ID,
  secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
});
const storage = createUploadStorage({ client, signingClient: client, bucket: env.S3_BUCKET });
let failed = false;

function check(ok: boolean, message: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

/** Starts an upload and sends its only part, but never completes it, like a tab that was closed. */
async function startAndAbandon(me: Client, name: string, projectId: string) {
  const plan = (await (
    await me.call('/uploads', {
      method: 'POST',
      body: JSON.stringify({ projectId, filename: name, bytes: 5 }),
    })
  ).json()) as { imageId: string };
  const checksum = md5('hello');
  const { url } = (await (
    await me.call(`/uploads/${plan.imageId}/parts/1/url?md5=${encodeURIComponent(checksum)}`)
  ).json()) as { url: string };
  const put = await fetch(url, {
    method: 'PUT',
    body: 'hello',
    headers: { 'content-md5': checksum },
  });
  if (!put.ok) throw new Error(`sending the part failed: ${put.status}`);
  const original = await prisma.imageVersion.findFirstOrThrow({
    where: { imageId: plan.imageId, kind: 'ORIGINAL' },
  });
  return { imageId: plan.imageId, storageKey: original.storageKey, uploadId: original.uploadId! };
}

/** True when storage no longer knows the upload (its parts were thrown away). */
async function partsGone(storageKey: string, uploadId: string): Promise<boolean> {
  try {
    await storage.listParts(storageKey, uploadId);
    return false;
  } catch (error) {
    return error instanceof Error && error.name === 'NoSuchUpload';
  }
}

async function listed(me: Client): Promise<ImageSummary[]> {
  return ((await (await me.call('/images')).json()) as { items: ImageSummary[] }).items;
}

try {
  const me = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-unfinished');
  const projectId = await makeProject(me);

  // 1. The studio deletes an unfinished upload from the library.
  const deleted = await startAndAbandon(me, 'closed-tab.jpg', projectId);
  check(
    !(await partsGone(deleted.storageKey, deleted.uploadId)),
    'the part is in storage at first',
  );
  const response = await me.call('/images/delete', {
    method: 'POST',
    body: JSON.stringify({ imageIds: [deleted.imageId] }),
  });
  const body = (await response.json()) as { deleted: number };
  check(response.status === 200 && body.deleted === 1, 'deleting the unfinished upload works');
  check(
    !(await listed(me)).some((item) => item.id === deleted.imageId),
    'it is gone from the list',
  );
  check(
    await partsGone(deleted.storageKey, deleted.uploadId),
    'its part was thrown away in storage',
  );
  const complete = await me.call(`/uploads/${deleted.imageId}/complete`, {
    method: 'POST',
    body: JSON.stringify({ parts: [{ partNumber: 1, etag: '"x"' }] }),
  });
  check(complete.status === 404, 'a tab that wakes up cannot complete it any more (404)');

  // 2. Nobody does anything: after a day, the worker releases it.
  const abandoned = await startAndAbandon(me, 'slept-laptop.nef', projectId);
  await prisma.image.update({
    where: { id: abandoned.imageId },
    data: { createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
  });
  console.log('      waiting for the worker sweep (runs every minute)…');
  let photo: ImageSummary | undefined;
  for (let waited = 0; waited < 90; waited += 3) {
    photo = (await listed(me)).find((item) => item.id === abandoned.imageId);
    if (photo?.status !== 'UPLOADING') break;
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  check(photo?.status === 'FAILED', 'the worker marked the day-old upload as failed');
  check(
    Boolean(photo?.problem?.includes('not finished')),
    'the tile says the upload was not finished',
  );
  check(
    await partsGone(abandoned.storageKey, abandoned.uploadId),
    'the worker threw its part away in storage',
  );
  const removed = (await (
    await me.call('/images/delete', {
      method: 'POST',
      body: JSON.stringify({ imageIds: [abandoned.imageId] }),
    })
  ).json()) as { deleted: number };
  check(removed.deleted === 1, 'the studio can then delete it');
} catch (error) {
  console.error(error);
  failed = true;
} finally {
  await prisma.$disconnect();
  client.destroy();
}

if (failed) {
  console.error('\nUnfinished-upload verification FAILED.');
  process.exit(1);
}
console.log('\nUnfinished-upload verification passed.');
