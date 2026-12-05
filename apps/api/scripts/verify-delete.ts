// Proves that deleting photos works through the real API and database, and only for their own studio.
//   pnpm verify:delete
// The API must be running (pnpm dev starts it). The worker does not need to run. Each run leaves two
// throwaway test users and studios, and three small photos (two of them deleted), in your local database.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnv } from '@shotroom/config';
import type { ImageSummary } from '@shotroom/shared';
import { createTestPhotoMaker } from './make-test-photos';
import { signUpWithStudio, type Client } from './signed-in-client';
import { uploadSmallFile } from './upload-small';

const env = loadEnv();
const api = `http://localhost:${env.API_PORT}`;
let failed = false;

function check(ok: boolean, message: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

async function listed(client: Client): Promise<string[]> {
  const body = (await (await client.call('/images')).json()) as { items: ImageSummary[] };
  return body.items.map((item) => item.id);
}

function remove(client: Client, imageIds: unknown) {
  return client.call('/images/delete', { method: 'POST', body: JSON.stringify({ imageIds }) });
}

const folder = await mkdtemp(join(tmpdir(), 'shootroom-verify-delete-'));
const maker = createTestPhotoMaker();

try {
  const me = await signUpWithStudio(api, env.WEB_ORIGIN, 'verify-delete');
  const other = await signUpWithStudio(api, env.WEB_ORIGIN, 'verify-delete-other');

  const path = join(folder, 'keep-or-delete.jpg');
  await maker.jpeg(path);
  const first = await uploadSmallFile(me, path);
  const second = await uploadSmallFile(me, path);
  const third = await uploadSmallFile(me, path);

  const stranger = await remove(other, [first]);
  check(
    stranger.status === 200 && ((await stranger.json()) as { deleted: number }).deleted === 0,
    "another studio's delete changes nothing (deleted: 0)",
  );
  check((await listed(me)).includes(first), 'the photo is still in its own studio after that');

  const response = await remove(me, [first, second]);
  const body = (await response.json()) as { deleted: number };
  check(response.status === 200 && body.deleted === 2, 'deleting two photos answers deleted: 2');
  const after = await listed(me);
  check(!after.includes(first) && !after.includes(second), 'both are gone from the list');
  check(after.includes(third), 'the third photo is still there');

  const again = (await (await remove(me, [first])).json()) as { deleted: number };
  check(again.deleted === 0, 'deleting the same photo again answers deleted: 0');

  const parts = await me.call(`/uploads/${first}/parts`);
  check(parts.status === 404, 'a deleted photo cannot be reached through the upload routes (404)');

  check((await remove(me, [])).status === 400, 'an empty list is refused (400)');
  check(
    (await remove(me, ['not-an-id'])).status === 400,
    'an id that is not a uuid is refused (400)',
  );

  const anonymous = await fetch(`${api}/images/delete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: env.WEB_ORIGIN },
    body: JSON.stringify({ imageIds: [third] }),
  });
  check(anonymous.status === 401, 'deleting without a login is refused (401)');
} catch (error) {
  console.error(error);
  failed = true;
} finally {
  await maker.close();
  await rm(folder, { recursive: true, force: true });
}

if (failed) {
  console.error('\nDelete verification FAILED.');
  process.exit(1);
}
console.log('\nDelete verification passed.');
