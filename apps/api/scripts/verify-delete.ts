// Proves that deleting photos works through the real API and database, and only for their own studio.
//   pnpm verify:delete
// The API must be running (pnpm dev starts it). The worker does not need to run. Each run leaves two
// throwaway test users and studios, and three small photos (one of them deleted), in your local database.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnv } from '@shotroom/config';
import { createPrismaClient } from '@shotroom/db';
import type { ImageSummary } from '@shotroom/shared';
import { createTestPhotoMaker } from './make-test-photos';
import { makeProject, signUpWithStudio, type Client } from './signed-in-client';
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

const folder = await mkdtemp(join(tmpdir(), 'shotroom-verify-delete-'));
const maker = createTestPhotoMaker();
const prisma = createPrismaClient(env.DATABASE_URL).$unscoped(
  'verify script: inspects rows of the studios it made, from outside the API',
);

try {
  const me = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-delete');
  const projectId = await makeProject(me);
  const other = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-delete-other');

  const path = join(folder, 'keep-or-delete.jpg');
  await maker.jpeg(path);
  const first = await uploadSmallFile(me, path, projectId);
  const second = await uploadSmallFile(me, path, projectId);
  const third = await uploadSmallFile(me, path, projectId);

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

  const where = { id: { in: [first, third] } };
  const visible = await prisma.image.findMany({ where, select: { id: true } });
  check(
    visible.length === 1 && visible[0]?.id === third && (await prisma.image.count({ where })) === 1,
    'the database client skips the deleted photo when it reads',
  );
  check(
    (await prisma.$withDeleted().image.count({ where })) === 2,
    'the database client finds it when asked for deleted photos by name',
  );

  const deletedList = async () => {
    const body = (await (await me.call('/images?view=deleted')).json()) as {
      items: ImageSummary[];
    };
    return body.items.map((item) => item.id);
  };
  const recentlyDeleted = await deletedList();
  check(
    recentlyDeleted.length === 2 &&
      recentlyDeleted.includes(first) &&
      recentlyDeleted.includes(second),
    'Recently deleted lists exactly the two deleted photos',
  );
  const restored = await me.call('/images/restore', {
    method: 'POST',
    body: JSON.stringify({ imageIds: [second] }),
  });
  check(
    restored.status === 200 &&
      (await listed(me)).includes(second) &&
      !(await deletedList()).includes(second),
    'a restored photo is back in the list and gone from Recently deleted',
  );

  check((await remove(me, [])).status === 400, 'an empty list is refused (400)');
  check(
    (await remove(me, ['not-an-id'])).status === 400,
    'an id that is not a uuid is refused (400)',
  );

  const anonymous = await fetch(`${api}/images/delete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: env.WEB_ORIGIN[0] },
    body: JSON.stringify({ imageIds: [third] }),
  });
  check(anonymous.status === 401, 'deleting without a login is refused (401)');
} catch (error) {
  console.error(error);
  failed = true;
} finally {
  await prisma.$disconnect();
  await maker.close();
  await rm(folder, { recursive: true, force: true });
}

if (failed) {
  console.error('\nDelete verification FAILED.');
  process.exit(1);
}
console.log('\nDelete verification passed.');
