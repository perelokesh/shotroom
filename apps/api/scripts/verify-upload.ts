// Signs up a throwaway user, then uploads a real file through the running API the way the browser does,
// and proves it arrived intact. (Each run leaves one throwaway test user and studio in your local database.)
//   pnpm verify:upload                     uploads a random 70 MB .arw test file (3 parts)
//   pnpm verify:upload ~/Pictures/a.jpg    uploads your own file
// The API must be running (pnpm dev). Needs the database, storage and BETTER_AUTH_SECRET set up as in the README.
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, stat, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { loadEnv } from '@shotroom/config';
import { createPrismaClient } from '@shotroom/db';
import { createStorageClient } from '@shotroom/storage';
import { makeProject, signUpWithStudio } from './signed-in-client';
import { md5 } from './upload-small';

const env = loadEnv();
const api = `http://localhost:${env.API_PORT}`;
const me = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-upload');
const projectId = await makeProject(me);
let failed = false;
function step(ok: boolean, message: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

async function sha256OfFile(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

async function json<T>(response: Response): Promise<T> {
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(`${response.status} ${body.error ?? response.statusText}`);
  return body;
}

let path = process.argv[2];
let temporary = false;
if (!path) {
  path = join(tmpdir(), `shotroom-verify-${Date.now()}.arw`);
  await writeFile(path, randomBytes(70 * 1024 * 1024));
  temporary = true;
}

const { size } = await stat(path);
const filename = basename(path);
const localHash = await sha256OfFile(path);
console.log(`Uploading ${filename} (${size} bytes)\nSHA-256 ${localHash}\n`);

const storage = createStorageClient({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  accessKeyId: env.S3_ACCESS_KEY_ID,
  secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
});

try {
  // RAW and JPEG only (ADR 0019): a phone picture is refused before anything is stored.
  const phone = await me.call(`/uploads`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectId, filename: 'IMG_0001.HEIC', bytes: 1024 }),
  });
  const phoneError = ((await phone.json()) as { error?: string }).error;
  step(
    phone.status === 400 &&
      phoneError === 'Set your camera to save JPEG or RAW, then upload again.',
    `API refuses a .heic file: ${phone.status} "${phoneError}"`,
  );

  const plan = await json<{ imageId: string; partSize: number; partCount: number }>(
    await me.call(`/uploads`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projectId, filename, bytes: size }),
    }),
  );
  step(true, `API started the upload in ${plan.partCount} part(s) of up to ${plan.partSize} bytes`);

  const handle = await open(path, 'r');
  const etags = new Map<number, string>();

  async function sendPart(partNumber: number) {
    const start = (partNumber - 1) * plan.partSize;
    const length = Math.min(plan.partSize, size - start);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, start);
    const checksum = md5(buffer);
    const { url } = await json<{ url: string }>(
      await me.call(
        `/uploads/${plan.imageId}/parts/${partNumber}/url?md5=${encodeURIComponent(checksum)}`,
      ),
    );
    if (partNumber === 1) {
      // A part damaged on the way (here: one byte changed) must be refused by storage itself.
      const damaged = Buffer.from(buffer);
      damaged[0] = damaged[0]! ^ 0xff;
      const refused = await fetch(url, {
        method: 'PUT',
        body: damaged,
        headers: { 'content-md5': checksum },
      });
      step(refused.status === 400, 'storage refuses a damaged part (its checksum does not match)');
    }
    const response = await fetch(url, {
      method: 'PUT',
      body: buffer,
      headers: { 'content-md5': checksum },
    });
    const etag = response.headers.get('etag');
    if (!response.ok || !etag) throw new Error(`part ${partNumber} failed: ${response.status}`);
    etags.set(partNumber, etag);
  }

  // Send the first part, then behave like a browser that was closed and reopened:
  // ask the API which parts already exist, and only send the rest.
  await sendPart(1);
  step(true, 'sent part 1');

  const existing = await json<{ parts: { partNumber: number; etag: string }[] }>(
    await me.call(`/uploads/${plan.imageId}/parts`),
  );
  step(
    existing.parts.some((part) => part.partNumber === 1),
    'API lists part 1 as already stored (this is how an upload resumes)',
  );
  for (const part of existing.parts) etags.set(part.partNumber, part.etag);

  for (let n = 1; n <= plan.partCount; n++) {
    if (!etags.has(n)) {
      await sendPart(n);
      step(true, `sent part ${n}`);
    }
  }
  await handle.close();

  const parts = [...etags.entries()].map(([partNumber, etag]) => ({ partNumber, etag }));
  const done = await json<{ status: string }>(
    await me.call(`/uploads/${plan.imageId}/complete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ parts }),
    }),
  );
  step(done.status === 'UPLOADED', 'API completed the upload');

  const list = await json<{ items: { id: string; status: string; bytes: number }[] }>(
    await me.call(`/images`),
  );
  const row = list.items.find((item) => item.id === plan.imageId);
  step(
    row?.status === 'UPLOADED' && row.bytes === size,
    'the image list shows it as UPLOADED with the right size',
  );

  // Read the stored original back and compare it with the file on disk.
  const key = await findKey(plan.imageId);
  const object = await storage.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
  const hash = createHash('sha256');
  for await (const chunk of object.Body as AsyncIterable<Uint8Array>) hash.update(chunk);
  const storedHash = hash.digest('hex');
  step(
    storedHash === localHash,
    `stored original is byte for byte identical (SHA-256 ${storedHash})`,
  );
} catch (error) {
  step(false, `unexpected error: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  storage.destroy();
  if (temporary) await rm(path, { force: true });
}

/** Looks up where the API stored the original. */
async function findKey(imageId: string): Promise<string> {
  const prisma = createPrismaClient(env.DATABASE_URL).$unscoped(
    'verify script: inspects rows of the studio it made, from outside the API',
  );
  try {
    const version = await prisma.imageVersion.findFirstOrThrow({
      where: { imageId, kind: 'ORIGINAL' },
      select: { storageKey: true },
    });
    return version.storageKey;
  } finally {
    await prisma.$disconnect();
  }
}

console.log(failed ? '\nUpload verification FAILED.' : '\nUpload verification passed.');
process.exitCode = failed ? 1 : 0;
