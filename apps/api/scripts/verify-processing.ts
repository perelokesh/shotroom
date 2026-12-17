// Proves the worker does its job on real files, through the real queue, database and storage:
// the SHA-256 is right, the preview and thumbnail are upright and carry no location,
// and a file that has no preview inside is reported honestly instead of failing quietly.
//   pnpm verify:processing
// The API and the worker must be running (pnpm dev starts both). Each run leaves a throwaway test user,
// studio and four small photos in your local database.
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnv } from '@shotroom/config';
import { PREVIEW_MAX_EDGE, THUMBNAIL_MAX_EDGE, type ImageSummary } from '@shotroom/shared';
import sharp from 'sharp';
import { createTestPhotoMaker, TEST_TAKEN_AT } from './make-test-photos';
import { makeProject, signUpWithStudio } from './signed-in-client';
import { uploadSmallFile, waitForWorker } from './upload-small';

const env = loadEnv();
const api = `http://localhost:${env.API_PORT}`;
let failed = false;

function check(ok: boolean, message: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

const sha256 = async (path: string) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');

/** Downloads one of the copies through its temporary address and reads its size and metadata. */
async function inspect(url: string | null) {
  if (!url) return null;
  const response = await fetch(url);
  const bytes = Buffer.from(await response.arrayBuffer());
  const meta = await sharp(bytes).metadata();
  return {
    ok: response.ok,
    type: response.headers.get('content-type'),
    width: meta.width,
    height: meta.height,
    hasCameraData: meta.exif !== undefined || meta.orientation !== undefined,
  };
}

const folder = await mkdtemp(join(tmpdir(), 'shotroom-verify-processing-'));
const maker = createTestPhotoMaker();

try {
  const me = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-processing');
  const projectId = await makeProject(me);
  const other = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-processing-other');

  // Four photos: a JPEG, a RAW with a preview inside, a RAW without one, and a file that is not a photo.
  const jpegPath = join(folder, 'held-sideways.jpg');
  const rawPath = join(folder, 'with-preview.dng');
  const emptyPath = join(folder, 'no-preview.dng');
  const junkPath = join(folder, 'not-a-photo.cr2');
  await maker.jpeg(jpegPath);
  await maker.rawWithPreview(rawPath);
  await maker.rawWithoutPreview(emptyPath);
  await writeFile(junkPath, randomBytes(50_000));

  const ids = {
    jpeg: await uploadSmallFile(me, jpegPath, projectId),
    raw: await uploadSmallFile(me, rawPath, projectId),
    empty: await uploadSmallFile(me, emptyPath, projectId),
    junk: await uploadSmallFile(me, junkPath, projectId),
  };
  console.log('Uploaded four test photos. Waiting for the worker...\n');
  const done: Record<keyof typeof ids, ImageSummary> = {
    jpeg: await waitForWorker(me, ids.jpeg),
    raw: await waitForWorker(me, ids.raw),
    empty: await waitForWorker(me, ids.empty),
    junk: await waitForWorker(me, ids.junk),
  };

  // 1. A JPEG held sideways
  const jpeg = done.jpeg;
  check(jpeg.previewState === 'READY', 'the JPEG got its preview and thumbnail');
  check(jpeg.sha256 === (await sha256(jpegPath)), 'the JPEG SHA-256 equals the file that was sent');
  check(
    jpeg.width === 2000 && jpeg.height === 3000,
    'the JPEG size is given upright (2000 by 3000)',
  );
  check(jpeg.takenAt === TEST_TAKEN_AT, 'the JPEG capture time was read from the file');
  const jpegPreview = await inspect(jpeg.previewUrl);
  const jpegThumb = await inspect(jpeg.thumbnailUrl);
  check(
    jpegPreview?.ok === true && jpegPreview.type === 'image/jpeg',
    'the preview downloads through its temporary address as a JPEG',
  );
  check(
    jpegPreview?.width === 1365 && jpegPreview.height === PREVIEW_MAX_EDGE,
    `the preview is upright and ${PREVIEW_MAX_EDGE} pixels on its long side`,
  );
  check(
    jpegThumb?.width === 320 && jpegThumb.height === THUMBNAIL_MAX_EDGE,
    `the thumbnail is upright and ${THUMBNAIL_MAX_EDGE} pixels on its long side`,
  );
  check(
    jpegPreview?.hasCameraData === false && jpegThumb?.hasCameraData === false,
    'neither copy carries camera data (the GPS position stayed in the original)',
  );

  // 2. A RAW file with a preview inside
  const raw = done.raw;
  check(raw.previewState === 'READY', 'the RAW file got its preview and thumbnail');
  check(raw.sha256 === (await sha256(rawPath)), 'the RAW SHA-256 equals the file that was sent');
  check(raw.takenAt === TEST_TAKEN_AT, 'the RAW capture time was read from the file');
  const rawPreview = await inspect(raw.previewUrl);
  check(
    rawPreview?.width === 1365 && rawPreview.height === PREVIEW_MAX_EDGE,
    'the RAW preview was turned upright by the RAW file orientation',
  );

  // 3. A RAW file with nothing inside it, and a file that is not a photo
  const empty = done.empty;
  check(
    empty.previewState === 'UNAVAILABLE',
    'a RAW file with no preview is reported as unavailable',
  );
  check(empty.problem?.includes('no preview inside') === true, 'and says why, in plain words');
  check(empty.sha256 === (await sha256(emptyPath)), 'its SHA-256 is still saved');
  check(empty.thumbnailUrl === null && empty.previewUrl === null, 'and no copies are offered');
  const junk = done.junk;
  check(
    junk.previewState === 'UNAVAILABLE',
    'a file that is not a photo is reported as unavailable',
  );
  check(junk.problem?.includes('could not be read') === true, 'and says it could not be read');
  check(junk.sha256 === (await sha256(junkPath)), 'its SHA-256 is still saved');

  // 4. Privacy between studios
  const others = (await (await other.call('/images')).json()) as { items: unknown[] };
  check(others.items.length === 0, 'another studio sees none of these photos or their addresses');
} catch (error) {
  check(false, `unexpected error: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await maker.close();
  await rm(folder, { recursive: true, force: true });
}

console.log(failed ? '\nProcessing verification FAILED.' : '\nProcessing verification passed.');
process.exitCode = failed ? 1 : 0;
