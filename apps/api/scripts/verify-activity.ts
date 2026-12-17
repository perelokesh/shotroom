// Proves the activity log through the real API and database: confirming a deal, adding an event,
// uploading a batch of photos and making a share link each write one line, in that order; a change
// that is refused or rolled back writes none; and one studio never sees another's lines.
//   pnpm verify:activity
// The API must be running (pnpm dev starts it). The worker does not need to run. Each run leaves two
// throwaway test users and studios, with an enquiry, a project, an event, three small photos and a
// share link, in your local database.
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnv } from '@shotroom/config';
import { createPrismaClient } from '@shotroom/db';
import type {
  ActivityItem,
  ActivityListResponse,
  ConvertEnquiryResponse,
  EnquiryResponse,
  EventResponse,
} from '@shotroom/shared';
import { recordActivity } from '../src/activity';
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

async function call<T>(client: Client, path: string, method = 'GET', body?: unknown) {
  const response = await client.call(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as T };
}

const log = async (client: Client, query = '') =>
  (await call<ActivityListResponse>(client, `/activity${query}`)).body;
const kinds = (items: ActivityItem[]) => items.map((item) => item.kind);

const folder = await mkdtemp(join(tmpdir(), 'shotroom-verify-activity-'));
const maker = createTestPhotoMaker();
const prisma = createPrismaClient(env.DATABASE_URL);

try {
  const alice = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-activity');
  const bob = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-activity-other');
  check((await log(alice)).items.length === 0, 'a new studio starts with an empty log');

  // 1. Confirm a deal.
  const enquiry = await call<EnquiryResponse>(alice, '/enquiries', 'POST', {
    name: 'Priya & Arjun',
    eventType: 'Wedding',
  });
  const enquiryId = enquiry.body.enquiry.id;
  const converted = await call<ConvertEnquiryResponse>(
    alice,
    `/enquiries/${enquiryId}/convert`,
    'POST',
    {},
  );
  check(converted.status === 201, 'alice confirms the deal (201)');
  const projectId = converted.body.project.id;
  check(
    kinds((await log(alice)).items).join() === 'deal.confirmed',
    'confirming the deal writes one line',
  );
  const again = await call(alice, `/enquiries/${enquiryId}/convert`, 'POST', {});
  check(
    again.status === 409 && (await log(alice)).items.length === 1,
    'confirming it again is refused (409) and writes nothing',
  );

  // 2. Add an event.
  const event = await call<EventResponse>(alice, `/projects/${projectId}/events`, 'POST', {
    name: 'Haldi',
  });
  check(event.status === 201, 'alice adds an event (201)');
  const unknownCrew = await call(alice, `/projects/${projectId}/events`, 'POST', {
    name: 'Reception',
    photographers: [{ photographerId: randomUUID() }],
  });
  check(
    unknownCrew.status === 400 && (await log(alice)).items.length === 2,
    'an event refused for an unknown photographer writes nothing',
  );

  // 3. Upload a batch of three files at the same moment.
  const path = join(folder, 'activity.jpg');
  await maker.jpeg(path);
  const batchId = randomUUID();
  const photoIds = await Promise.all(
    [1, 2, 3].map(() => uploadSmallFile(alice, path, projectId, { batchId })),
  );
  const afterUpload = await log(alice);
  const uploaded = afterUpload.items.filter((item) => item.kind === 'photos.uploaded');
  check(
    uploaded.length === 1 && uploaded[0]?.count === 3,
    'three files of one batch, finishing together, are one line that counts 3',
  );
  await uploadSmallFile(alice, path, projectId);
  const single = (await log(alice)).items.filter((item) => item.kind === 'photos.uploaded');
  check(
    single.length === 2 && single[0]?.count === 1,
    'a file sent without a batch is a line of its own',
  );

  // 4. Make a share link.
  const share = await call<{ share: { id: string } }>(alice, '/shares', 'POST', {
    projectId,
    name: 'Haldi picks',
    imageIds: photoIds,
    expiresInDays: 30,
    downloads: [],
  });
  check(share.status === 201, 'alice makes a share link (201)');

  const { items } = await log(alice);
  check(
    kinds(items).join() ===
      [
        'share.created',
        'photos.uploaded',
        'photos.uploaded',
        'event.added',
        'deal.confirmed',
      ].join(),
    'the log lists them newest first: link, single file, batch, event, deal',
  );
  const [link, , batch, added, deal] = items;
  check(
    items.every((item) => item.actor?.name === 'verify-activity' && item.project?.id === projectId),
    'every line names alice and links to the project',
  );
  check(
    added?.kind === 'event.added' && added.event?.id === event.body.event.id,
    'the event line links to the event',
  );
  check(
    deal?.kind === 'deal.confirmed' && deal.payload.clientName === 'Priya & Arjun',
    'the deal line names the client',
  );
  check(
    link?.kind === 'share.created' &&
      link.payload.shareLinkId === share.body.share.id &&
      link.payload.photoCount === 3,
    'the link line names the link and its 3 photos',
  );
  check(batch?.count === 3, 'the batch line still counts 3');

  // Filters.
  check(
    kinds((await log(alice, '?kind=photos.uploaded')).items).join() ===
      'photos.uploaded,photos.uploaded',
    'the kind filter shows only that kind',
  );
  check(
    (await log(alice, `?projectId=${projectId}`)).items.length === 5,
    "the project filter keeps the project's lines",
  );
  check(
    (await log(alice, `?projectId=${randomUUID()}`)).items.length === 0,
    'another project shows nothing',
  );

  // A rolled-back transaction leaves no line.
  const companyId = (
    await prisma.$unscoped('verify script: finds the studio it made').project.findFirstOrThrow({
      where: { id: projectId },
      select: { companyId: true },
    })
  ).companyId;
  const before = await prisma.activityEvent.count({ where: { companyId } });
  const rolledBack = await prisma
    .$transaction(async (tx) => {
      await recordActivity(tx, {
        kind: 'event.added',
        companyId,
        projectId,
        actor: null,
        payload: { name: 'Never saved' },
      });
      throw new Error('roll back');
    })
    .then(
      () => false,
      (error: unknown) => error instanceof Error && error.message === 'roll back',
    );
  check(
    rolledBack && (await prisma.activityEvent.count({ where: { companyId } })) === before,
    'a line written in a transaction that is rolled back is not saved',
  );

  // Studio isolation.
  check((await log(bob)).items.length === 0, "bob's log has none of alice's lines");
  check(
    (await log(bob, `?projectId=${projectId}`)).items.length === 0,
    "bob asking for alice's project gets nothing",
  );
  const unsigned = await fetch(`${api}/activity`);
  check(unsigned.status === 401, 'the log needs a login (401)');
} catch (error) {
  console.error(error);
  failed = true;
} finally {
  await prisma.$disconnect();
  await maker.close();
  await rm(folder, { recursive: true, force: true });
}

if (failed) {
  console.error('\nActivity verification FAILED.');
  process.exit(1);
}
console.log('\nActivity verification passed.');
