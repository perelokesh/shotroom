// Proves that share links show exactly the photos they should, through the real API, database,
// storage and worker, and that downloads hand out the right files.
//   pnpm verify:sharing
// The API and the worker must be running (pnpm dev starts both). Leaves two throwaway test users and
// studios, a few small photos and two links in your local database. Prints the gallery address, so
// you can open it in a browser as a client would.
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnv } from '@shotroom/config';
import {
  VISITOR_HEADER,
  type DownloadResponse,
  type GalleryResponse,
  type ShareSummary,
} from '@shotroom/shared';
import sharp from 'sharp';
import { createTestPhotoMaker } from './make-test-photos';
import { makeProject, signUpWithStudio, type Client } from './signed-in-client';
import { uploadSmallFile, waitForWorker } from './upload-small';

const env = loadEnv();
const api = `http://localhost:${env.API_PORT}`;
let failed = false;

function check(ok: boolean, message: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const publicCall = (path: string) => fetch(`${api}/public/shares/${path}`);

async function makeLink(
  client: Client,
  projectId: string,
  imageIds: string[],
  downloads = ['ORIGINAL', 'JPEG_COPY', 'WEB_COPY'],
) {
  const response = await client.call('/shares', {
    method: 'POST',
    body: JSON.stringify({
      projectId,
      name: 'Verify gallery',
      imageIds,
      expiresInDays: 30,
      downloads,
    }),
  });
  const body = (await response.json()) as { share: ShareSummary; imageId?: string };
  return { status: response.status, share: body.share, refusedId: body.imageId };
}

/** Asks for a download until it is ready, then fetches the file. */
async function downloadFile(
  path: string,
): Promise<{ bytes: Buffer; filename: string; disposition: string }> {
  for (let tries = 0; tries < 60; tries++) {
    const response = await publicCall(path);
    const body = (await response.json()) as DownloadResponse & { error?: string };
    if (!response.ok && response.status !== 202)
      throw new Error(`${response.status} ${body.error}`);
    if (body.status === 'READY') {
      const file = await fetch(body.url);
      return {
        bytes: Buffer.from(await file.arrayBuffer()),
        filename: body.filename,
        disposition: file.headers.get('content-disposition') ?? '',
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error('The copy was not ready within 90 seconds. Is the worker running?');
}

const folder = await mkdtemp(join(tmpdir(), 'shotroom-verify-sharing-'));
const maker = createTestPhotoMaker();

try {
  const me = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-sharing');
  const other = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-sharing-other');

  const jpegPath = join(folder, 'IMG_0412.jpg');
  const rawPath = join(folder, 'DSC_0001.dng');
  await maker.jpeg(jpegPath);
  await maker.rawWithPreview(rawPath);
  const wedding = await makeProject(me, 'Priya & Arjun');
  const newborn = await makeProject(me, 'Newborn');
  const theirProject = await makeProject(other, 'Their wedding');
  const jpeg = await uploadSmallFile(me, jpegPath, wedding);
  const raw = await uploadSmallFile(me, rawPath, wedding);
  const later = await uploadSmallFile(me, jpegPath, wedding);
  const elsewhere = await uploadSmallFile(me, jpegPath, newborn);
  const theirs = await uploadSmallFile(other, jpegPath, theirProject);
  for (const id of [jpeg, raw, later, elsewhere]) await waitForWorker(me, id);
  await waitForWorker(other, theirs);

  // Photos belong to projects
  const listOf = async (projectId: string) =>
    (
      (await (await me.call(`/images?projectId=${projectId}`)).json()) as {
        items: { id: string; project: { name: string } }[];
      }
    ).items;
  const weddingPhotos = await listOf(wedding);
  check(
    weddingPhotos
      .map((photo) => photo.id)
      .sort()
      .join() === [jpeg, raw, later].sort().join() &&
      weddingPhotos.every((photo) => photo.project.name === 'Priya & Arjun'),
    "the library filtered by project lists only that project's photos, with its name",
  );
  check(
    (await listOf(newborn)).map((photo) => photo.id).join() === elsewhere,
    'the other project lists only its own photo',
  );

  // Making a link
  const mixed = await makeLink(me, wedding, [jpeg, elsewhere, raw]);
  check(
    mixed.status === 422 && mixed.refusedId === elsewhere,
    "a link refuses another project's photo (422) and names it",
  );
  const foreign = await makeLink(me, wedding, [jpeg, theirs]);
  check(
    foreign.status === 422 && foreign.refusedId === theirs,
    "a link refuses another studio's photo (422) and names it",
  );
  const noProject = await makeLink(me, theirProject, [jpeg]);
  check(noProject.status === 404, "a link cannot be made in another studio's project (404)");
  const { status, share } = await makeLink(me, wedding, [jpeg, raw, later]);
  check(
    status === 201 && share.photoCount === 3 && share.project.id === wedding,
    "a link holds the project's 3 photos and names its project",
  );
  const stranger = await makeLink(other, theirProject, [jpeg]);
  check(stranger.status === 422, "another studio cannot put this studio's photo in its own link");

  // A shared photo stays in its project while the link is on
  const move = await me.call('/images/move', {
    method: 'POST',
    body: JSON.stringify({ imageIds: [jpeg], projectId: newborn }),
  });
  const moveBody = (await move.json()) as { links?: string[] };
  check(
    move.status === 409 && moveBody.links?.join() === 'Verify gallery',
    'a photo in a link of its project cannot move to another project (409, names the link)',
  );
  const movedBack = await me.call('/images/move', {
    method: 'POST',
    body: JSON.stringify({ imageIds: [elsewhere], projectId: wedding }),
  });
  check(
    movedBack.status === 200 && (await listOf(newborn)).length === 0,
    'a photo in no link moves to another project',
  );
  const mine = (await (await me.call('/shares')).json()) as { items: ShareSummary[] };
  const theirsList = (await (await other.call('/shares')).json()) as { items: ShareSummary[] };
  check(
    mine.items.some((item) => item.id === share.id),
    'the link is in the studio list',
  );
  check(
    !theirsList.items.some((item) => item.id === share.id),
    "it is not in another studio's list",
  );

  // What a client sees
  const opened = await publicCall(share.token);
  const gallery = (await opened.json()) as GalleryResponse;
  check(opened.status === 200, 'the gallery opens without a login');
  check(
    opened.headers.get('x-robots-tag') === 'noindex, nofollow',
    'search engines are told to stay out',
  );
  check(
    gallery.photos.map((photo) => photo.id).join() === [jpeg, raw, later].join(),
    'it shows the 3 photos in the order chosen',
  );
  check(gallery.studioName === 'verify-sharing studio', 'it names the studio');
  const thumb = await fetch(gallery.photos[0]!.thumbnailUrl);
  check(thumb.ok, 'its thumbnail addresses work');
  check(
    gallery.photos.every((photo) => photo.thumbnailWidth && photo.previewWidth),
    'each photo says how wide its files are, so the browser can pick a sharp one',
  );
  const jpegTile = gallery.photos.find((photo) => photo.id === jpeg)!;
  const gridFile = jpegTile.gridUrl ? await fetch(jpegTile.gridUrl) : null;
  const gridMeta = gridFile?.ok
    ? await sharp(Buffer.from(await gridFile.arrayBuffer())).metadata()
    : null;
  check(
    jpegTile.gridWidth === 720 && gridMeta?.width === 720 && gridMeta.height === 1080,
    'a new upload has a grid image for the gallery, 1080 px on its longest side',
  );

  // Likes
  const visitor = randomUUID();
  const like = (liked: boolean, who = visitor) =>
    fetch(`${api}/public/shares/${share.token}/photos/${jpeg}/like`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [VISITOR_HEADER]: who },
      body: JSON.stringify({ liked }),
    });
  const seenBy = async (who: string) =>
    (await (
      await fetch(`${api}/public/shares/${share.token}`, { headers: { [VISITOR_HEADER]: who } })
    ).json()) as GalleryResponse;
  check((await like(true)).ok, 'a client can like a photo');
  check(
    (await seenBy(visitor)).photos.find((photo) => photo.id === jpeg)?.liked === true,
    'the like is there when the same browser opens the gallery again',
  );
  check(
    (await seenBy(randomUUID())).photos.every((photo) => !photo.liked),
    'another visitor does not see it as their like',
  );
  const counted = (await (await me.call('/shares')).json()) as { items: ShareSummary[] };
  check(
    counted.items.find((item) => item.id === share.id)?.likeCount === 1,
    'the studio sees 1 like on the link',
  );
  await like(false);
  check(
    (await seenBy(visitor)).photos.every((photo) => !photo.liked),
    'taking the like back removes it',
  );

  await me.call('/images/delete', { method: 'POST', body: JSON.stringify({ imageIds: [later] }) });
  const afterDelete = (await (await publicCall(share.token)).json()) as GalleryResponse;
  check(
    !afterDelete.photos.some((photo) => photo.id === later),
    'a photo deleted after sharing disappears from the gallery',
  );
  check(
    (await publicCall(`${share.token}/photos/${later}/download?quality=ORIGINAL`)).status === 404,
    'and cannot be downloaded',
  );

  const altered = share.token.slice(0, -1) + (share.token.endsWith('A') ? 'B' : 'A');
  check((await publicCall(altered)).status === 404, 'an altered address is not found (404)');
  check(
    (await publicCall(`${share.token}/photos/${theirs}/download?quality=ORIGINAL`)).status === 404,
    "another studio's photo cannot be downloaded through this link",
  );

  // Downloads
  const original = await downloadFile(`${share.token}/photos/${jpeg}/download?quality=ORIGINAL`);
  check(
    sha256(original.bytes) === sha256(await readFile(jpegPath)),
    'the original downloads byte for byte as uploaded',
  );
  check(
    original.disposition.includes('attachment') && original.disposition.includes('IMG_0412.jpg'),
    'it is saved under its own name',
  );

  const fullJpeg = await downloadFile(`${share.token}/photos/${raw}/download?quality=JPEG_COPY`);
  const fullMeta = await sharp(fullJpeg.bytes).metadata();
  check(
    fullMeta.format === 'jpeg' && fullMeta.width === 2000 && fullMeta.height === 3000,
    'the RAW file gives a full-size upright JPEG (2000 x 3000)',
  );
  check(fullMeta.exif === undefined, 'the JPEG copy carries no camera data or location');
  check(fullJpeg.filename === 'DSC_0001.jpg', 'it is named after the original');

  const web = await downloadFile(`${share.token}/photos/${jpeg}/download?quality=WEB_COPY`);
  const webMeta = await sharp(web.bytes).metadata();
  check(
    webMeta.width === 2000 && webMeta.height === 3000,
    'a web copy does not enlarge a photo smaller than 3200 px',
  );

  const again = await publicCall(`${share.token}/photos/${jpeg}/download?quality=WEB_COPY`);
  check(
    ((await again.json()) as DownloadResponse).status === 'READY',
    'the second download of a copy is immediate',
  );

  const viewOnly = await makeLink(me, wedding, [jpeg], []);
  const refused = await publicCall(
    `${viewOnly.share.token}/photos/${jpeg}/download?quality=ORIGINAL`,
  );
  check(refused.status === 403, 'a view-only link refuses downloads (403)');

  // Turning it off
  check(
    (await other.call(`/shares/${share.id}/revoke`, { method: 'POST' })).status === 404,
    'another studio cannot turn the link off',
  );
  check(
    (await me.call(`/shares/${share.id}/revoke`, { method: 'POST' })).status === 204,
    'the studio turns the link off',
  );
  check(
    (await publicCall(share.token)).status === 410,
    'a turned-off link says it is no longer available (410)',
  );

  console.log(
    `\nOpen the view-only gallery as a client would:\n  ${env.WEB_ORIGIN[0]}/s/${viewOnly.share.token}`,
  );
} catch (error) {
  console.error(error);
  failed = true;
} finally {
  await maker.close();
  await rm(folder, { recursive: true, force: true });
}

if (failed) {
  console.error('\nSharing verification FAILED.');
  process.exit(1);
}
console.log('\nSharing verification passed.');
