// Proves the activity log through the real API and database: logging an enquiry, moving it,
// confirming a deal, adding an event, uploading a batch of photos (which moves the delivery on),
// making a share link, a client opening and liking it, and turning it off each write one line, in
// that order; a change that is refused or rolled back writes none; the filters (kind, project, from
// and to) work; and one studio never sees another's lines.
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
import {
  VISITOR_HEADER,
  addCalendarDays,
  istToday,
  type ActivityItem,
  type ActivityListResponse,
  type ConvertEnquiryResponse,
  type EnquiryResponse,
  type EventResponse,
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

  // 1. Log an enquiry and move it.
  const enquiry = await call<EnquiryResponse>(alice, '/enquiries', 'POST', {
    name: 'Priya & Arjun',
    eventType: 'Wedding',
  });
  const enquiryId = enquiry.body.enquiry.id;
  check(
    kinds((await log(alice)).items).join() === 'enquiry.logged',
    'logging an enquiry writes one line',
  );
  const moved = await call(alice, `/enquiries/${enquiryId}/status`, 'POST', {
    version: 1,
    status: 'TALKING',
  });
  const stale = await call(alice, `/enquiries/${enquiryId}/status`, 'POST', {
    version: 1,
    status: 'NEW',
  });
  check(
    moved.status === 200 &&
      stale.status === 409 &&
      kinds((await log(alice)).items).join() === 'enquiry.status_changed,enquiry.logged',
    'moving it writes one line; a stale move (409) writes none',
  );

  // 2. Confirm a deal.
  const converted = await call<ConvertEnquiryResponse>(
    alice,
    `/enquiries/${enquiryId}/convert`,
    'POST',
    {},
  );
  check(converted.status === 201, 'alice confirms the deal (201)');
  const projectId = converted.body.project.id;
  check(
    kinds((await log(alice)).items)[0] === 'deal.confirmed' &&
      (await log(alice)).items.length === 3,
    'confirming the deal writes one line',
  );
  const again = await call(alice, `/enquiries/${enquiryId}/convert`, 'POST', {});
  check(
    again.status === 409 && (await log(alice)).items.length === 3,
    'confirming it again is refused (409) and writes nothing',
  );

  // 3. Add an event.
  const event = await call<EventResponse>(alice, `/projects/${projectId}/events`, 'POST', {
    name: 'Haldi',
  });
  check(event.status === 201, 'alice adds an event (201)');
  const unknownCrew = await call(alice, `/projects/${projectId}/events`, 'POST', {
    name: 'Reception',
    photographers: [{ photographerId: randomUUID() }],
  });
  check(
    unknownCrew.status === 400 && (await log(alice)).items.length === 4,
    'an event refused for an unknown photographer writes nothing',
  );

  // 4. Upload a batch of three files at the same moment.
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
  const deliveries = () =>
    log(alice, '?kind=delivery.changed').then(({ items }) =>
      items.map((item) => (item.kind === 'delivery.changed' ? item.payload.to : '')),
    );
  check(
    (await deliveries()).join() === 'PHOTOS_IN',
    'the first photos move the delivery to PHOTOS_IN, one line',
  );
  await uploadSmallFile(alice, path, projectId);
  const single = (await log(alice)).items.filter((item) => item.kind === 'photos.uploaded');
  check(
    single.length === 2 && single[0]?.count === 1 && (await deliveries()).length === 1,
    'a file sent without a batch is a line of its own, and does not move the delivery again',
  );

  // 5. Make a share link; a client opens it and likes a photo; alice turns it off.
  const share = await call<{ share: { id: string; token: string } }>(alice, '/shares', 'POST', {
    projectId,
    name: 'Haldi picks',
    imageIds: photoIds,
    expiresInDays: 30,
    downloads: [],
  });
  check(share.status === 201, 'alice makes a share link (201)');
  check(
    (await deliveries()).join() === 'GALLERY_SENT,PHOTOS_IN',
    'the live link moves the delivery to GALLERY_SENT, one line',
  );
  const visitor = randomUUID();
  const open = (who: string) =>
    fetch(`${api}/public/shares/${share.body.share.token}`, { headers: { [VISITOR_HEADER]: who } });
  await open(visitor);
  await open(visitor);
  await open(randomUUID());
  const opened = (await log(alice, '?kind=share.opened')).items;
  check(
    opened.length === 2 &&
      opened
        .map((item) => item.count)
        .sort()
        .join() === '1,2' &&
      opened.every((item) => item.actor === null),
    'opening the gallery is one line per browser per day, counted, with no studio person named',
  );
  const liked = await fetch(
    `${api}/public/shares/${share.body.share.token}/photos/${photoIds[0]}/like`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', [VISITOR_HEADER]: visitor },
      body: JSON.stringify({ liked: true }),
    },
  );
  check(
    liked.ok && (await log(alice, '?kind=photos.liked')).items.length === 1,
    'a client liking a photo writes a line',
  );
  const revoked = await call(alice, `/shares/${share.body.share.id}/revoke`, 'POST');
  check(revoked.status === 204, 'alice turns the link off (204)');
  await open(visitor);
  check(
    (await log(alice, '?kind=share.opened')).items.reduce((sum, item) => sum + item.count, 0) === 3,
    'a link that is off records no more visits',
  );

  const { items } = await log(alice);
  check(
    kinds(items).join() ===
      [
        'share.revoked',
        'photos.liked',
        'share.opened',
        'share.opened',
        'delivery.changed',
        'share.created',
        'photos.uploaded',
        'delivery.changed',
        'photos.uploaded',
        'event.added',
        'deal.confirmed',
        'enquiry.status_changed',
        'enquiry.logged',
      ].join(),
    'the log lists every line newest first, one per write',
  );
  const byKind = (kind: string) => items.find((item) => item.kind === kind);
  const studioLines = items.filter((item) => !['share.opened', 'photos.liked'].includes(item.kind));
  check(
    studioLines.every((item) => item.actor?.name === 'verify-activity'),
    'every line of the studio names alice',
  );
  check(
    items
      .filter((item) => !item.kind.startsWith('enquiry.'))
      .every((item) => item.project?.id === projectId),
    'every line after the deal links to the project',
  );
  const added = byKind('event.added');
  check(
    added?.kind === 'event.added' && added.event?.id === event.body.event.id,
    'the event line links to the event',
  );
  const deal = byKind('deal.confirmed');
  check(
    deal?.kind === 'deal.confirmed' && deal.payload.clientName === 'Priya & Arjun',
    'the deal line names the client',
  );
  const link = byKind('share.created');
  check(
    link?.kind === 'share.created' &&
      link.payload.shareLinkId === share.body.share.id &&
      link.payload.photoCount === 3,
    'the link line names the link and its 3 photos',
  );
  const batch = items.filter((item) => item.kind === 'photos.uploaded')[1];
  check(batch?.count === 3, 'the batch line still counts 3');

  // Filters.
  check(
    kinds((await log(alice, '?kind=photos.uploaded')).items).join() ===
      'photos.uploaded,photos.uploaded',
    'the kind filter shows only that kind',
  );
  check(
    (await log(alice, `?projectId=${projectId}`)).items.length === items.length - 2,
    "the project filter keeps the project's lines",
  );
  check(
    (await log(alice, `?projectId=${randomUUID()}`)).items.length === 0,
    'another project shows nothing',
  );
  const today = istToday();
  check(
    (await log(alice, `?from=${today}&to=${today}`)).items.length === items.length &&
      (await log(alice, `?from=${addCalendarDays(today, 1)}`)).items.length === 0 &&
      (await log(alice, `?to=${addCalendarDays(today, -1)}`)).items.length === 0,
    'the from and to filters count days in India: today has every line, tomorrow and yesterday none',
  );
  check(
    (await call(alice, `/activity?from=${today}&to=${addCalendarDays(today, -1)}`)).status === 400,
    'from after to is refused (400)',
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
