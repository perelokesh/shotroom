// Proves GET /home through the real API and database: a new studio's Home is empty; tomorrow's
// events come with their team and clashes; the next two weeks, the work waiting (an event over with
// no photos, an enquiry with no reply in three days, a link ending within a week) and the newest
// activity are listed and counted; payments are not available yet; and one studio never sees
// another's.
//   pnpm verify:home
// The API must be running (pnpm dev starts it). Each run leaves two throwaway test users and
// studios, with a few enquiries, projects, events, photographers, two small photos and two share
// links, in your local database.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnv } from '@shotroom/config';
import { createPrismaClient } from '@shotroom/db';
import {
  homeResponseSchema,
  type ConvertEnquiryResponse,
  type EnquiryResponse,
  type EventResponse,
  type HomeResponse,
  type ImageListResponse,
  type PhotographerResponse,
} from '@shotroom/shared';
import { addDays } from '../src/home';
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

const today = new Date().toISOString().slice(0, 10);
const home = async (client: Client): Promise<HomeResponse> => {
  const response = await call<unknown>(client, `/home?today=${today}`);
  if (response.status !== 200) throw new Error(`GET /home answered ${response.status}`);
  return homeResponseSchema.parse(response.body);
};

const folder = await mkdtemp(join(tmpdir(), 'shotroom-verify-home-'));
const prisma = createPrismaClient(env.DATABASE_URL).$unscoped(
  'verify script: ages an enquiry of a studio it made, from outside the API',
);

try {
  const alice = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-home');
  const bob = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-home-other');

  const fresh = await home(alice);
  check(
    fresh.today === today &&
      fresh.tomorrow.count === 0 &&
      fresh.upcoming.count === 0 &&
      fresh.waiting.count === 0 &&
      fresh.activity.count === 0 &&
      fresh.tomorrow.items.length + fresh.upcoming.items.length + fresh.waiting.items.length === 0,
    'a new studio has an empty Home',
  );
  check(
    fresh.payments.available === false && fresh.payments.items.length === 0,
    'payments are not available yet, and no amounts are made up',
  );

  // --- Alice's studio ---
  const person = async (name: string) =>
    (await call<PhotographerResponse>(alice, '/team', 'POST', { name })).body.photographer.id;
  const arjun = await person('Arjun');
  const dev = await person('Dev');
  const enquiry = async (name: string) =>
    (await call<EnquiryResponse>(alice, '/enquiries', 'POST', { name })).body.enquiry.id;

  const deal = await call<ConvertEnquiryResponse>(
    alice,
    `/enquiries/${await enquiry('Priya & Arjun')}/convert`,
    'POST',
    {
      projectName: 'Priya & Arjun',
      firstEvent: {
        name: 'Sangeet',
        date: addDays(today, 1),
        startTime: '19:00',
        photographers: [{ photographerId: arjun, role: 'Lead' }, { photographerId: dev }],
      },
    },
  );
  check(deal.status === 201, 'alice confirms a deal with an event tomorrow (201)');
  const projectId = deal.body.project.id;
  const addEvent = (body: Record<string, unknown>) =>
    call<EventResponse>(alice, `/projects/${projectId}/events`, 'POST', body);

  // Another of Arjun's events tomorrow, booked anyway: a clash on both.
  const clash = await addEvent({
    name: 'Mehndi',
    date: addDays(today, 1),
    startTime: '11:00',
    photographers: [{ photographerId: arjun }],
    allowDoubleBooking: true,
  });
  check(clash.status === 201, 'and books Arjun on a second event tomorrow anyway');
  await addEvent({ name: 'Wedding', date: addDays(today, 5) });
  await addEvent({ name: 'Too far', date: addDays(today, 20) });
  const past = await addEvent({ name: 'Haldi', date: addDays(today, -3) });
  const shot = await addEvent({ name: 'Engagement', date: addDays(today, -10) });

  // The Engagement has a photo under it; the Haldi has none.
  const maker = createTestPhotoMaker();
  const path = join(folder, 'home.jpg');
  await maker.jpeg(path);
  // Uploaded from the event's page: filed under the event as it arrives.
  const photo = await uploadSmallFile(alice, path, projectId, { eventId: shot.body.event.id });
  const filed = await prisma.image.findUnique({ where: { id: photo }, select: { eventId: true } });
  check(filed?.eventId === shot.body.event.id, 'a photo uploaded into an event is filed under it');
  const listed = await call<ImageListResponse>(alice, `/images?eventId=${shot.body.event.id}`);
  check(
    listed.body.items.map((item) => item.id).join() === photo && listed.body.counts.all === 1,
    "the event's photos list it, and only it",
  );
  const elsewhere = await call<ImageListResponse>(alice, `/images?eventId=${past.body.event.id}`);
  check(elsewhere.body.counts.all === 0, 'another event of the project lists nothing');

  // Bob's event, in his own studio, cannot take alice's photos.
  const bobDeal = await call<ConvertEnquiryResponse>(
    bob,
    `/enquiries/${(await call<EnquiryResponse>(bob, '/enquiries', 'POST', { name: 'Kabir' })).body.enquiry.id}/convert`,
    'POST',
    { projectName: 'Kabir', firstEvent: { name: 'Reception', date: addDays(today, 2) } },
  );
  const bobEvent = bobDeal.body.project.events[0]?.id;
  check(bobDeal.status === 201 && Boolean(bobEvent), 'bob confirms a deal with an event');
  const intoBob = await call(alice, '/uploads', 'POST', {
    projectId,
    eventId: bobEvent,
    filename: 'home.jpg',
    bytes: 1000,
  });
  check(intoBob.status === 404, "an upload into another studio's event is refused (404)");
  const intoBobsList = await call<ImageListResponse>(alice, `/images?eventId=${bobEvent}`);
  check(intoBobsList.body.counts.all === 0, "and alice cannot list that event's photos");

  // An enquiry nobody has touched for four days, one changed today, and a booked one.
  const quiet = await enquiry('Rohan Iyer');
  await enquiry('Sara & Imran');
  await prisma.$executeRaw`UPDATE "Enquiry" SET "updatedAt" = now() - interval '4 days' WHERE id = ${quiet}`;

  // A link ending in five days, and one in thirty.
  const share = (name: string, expiresInDays: number) =>
    call(alice, '/shares', 'POST', {
      projectId,
      name,
      imageIds: [photo],
      expiresInDays,
      downloads: [],
    });
  check((await share('Ending soon', 5)).status === 201, 'alice makes a link that ends in 5 days');
  await share('Ending later', 30);

  const full = await home(alice);
  const names = (items: { name: string }[]) => items.map((item) => item.name).join();
  check(
    full.tomorrow.count === 2 && names(full.tomorrow.items) === 'Mehndi,Sangeet',
    "tomorrow lists tomorrow's two events, earliest start first",
  );
  const sangeet = full.tomorrow.items.find((item) => item.name === 'Sangeet');
  check(
    sangeet?.photographers.map((p) => `${p.name}:${p.role ?? ''}`).join() === 'Arjun:Lead,Dev:',
    'with who shoots them and their role',
  );
  check(
    sangeet?.clashes.length === 1 &&
      sangeet.clashes[0]?.photographer.name === 'Arjun' &&
      sangeet.clashes[0]?.event.name === 'Mehndi',
    'and the clash: Arjun is on the Mehndi the same day',
  );
  check(
    full.upcoming.count === 1 && names(full.upcoming.items) === 'Wedding',
    'coming up lists the next two weeks, without tomorrow and without what is further away',
  );
  const waiting = full.waiting.items.map((item) =>
    item.kind === 'link-expiring'
      ? `link:${item.link.name}`
      : item.kind === 'enquiry-follow-up'
        ? `enquiry:${item.enquiry.name}`
        : `event:${item.event.name}`,
  );
  check(
    full.waiting.count === 3 &&
      waiting.join() === 'link:Ending soon,enquiry:Rohan Iyer,event:Haldi' &&
      past.status === 201,
    'work waiting: the link ending this week, the enquiry with no reply in three days, the event over with no photos',
  );
  check(
    full.activity.count >= 5 &&
      full.activity.items.length === Math.min(full.activity.count, 10) &&
      full.activity.items[0]?.kind === 'share.created',
    'recent activity lists the newest lines first, at most 10',
  );

  // Twelve more events next week: the list stops at 10, the count does not.
  for (let index = 0; index < 12; index += 1) {
    await addEvent({ name: `Shoot ${String(index).padStart(2, '0')}`, date: addDays(today, 7) });
  }
  const many = await home(alice);
  check(
    many.upcoming.count === 13 && many.upcoming.items.length === 10,
    'each list holds at most 10, and its count says how many there are',
  );

  // --- Bob sees none of it, only his own event ---
  const other = await home(bob);
  const seen = JSON.stringify(other);
  check(
    other.tomorrow.count === 0 &&
      other.upcoming.items.map((event) => event.name).join() === 'Reception' &&
      other.waiting.count === 0 &&
      !seen.includes(projectId) &&
      !seen.includes(photo),
    "another studio's Home shows nothing of this studio's",
  );
  check(
    (await call(alice, `/home?today=${addDays(today, 9)}`)).status === 400,
    'a day far from today is refused (400)',
  );
} finally {
  await prisma.$disconnect();
  await rm(folder, { recursive: true, force: true });
}

if (failed) {
  console.error('\nHome verification failed.');
  process.exit(1);
}
console.log('\nHome verification passed.');
