// Proves the CRM rules through the real API and database: one studio cannot read or change another's
// enquiries, projects, events, team or photos, and converting an enquiry books it exactly once.
//   pnpm verify:crm
// The API must be running (pnpm dev starts it). Each run leaves two throwaway test users and
// studios, with a few enquiries, projects, events, photographers and one small photo, in your local
// database.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnv } from '@shotroom/config';
import { createPrismaClient } from '@shotroom/db';
import type {
  ConvertEnquiryResponse,
  EnquiryListResponse,
  EnquiryResponse,
  EventResponse,
  PhotographerResponse,
  ProjectResponse,
} from '@shotroom/shared';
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

const folder = await mkdtemp(join(tmpdir(), 'shotroom-verify-crm-'));
const prisma = createPrismaClient(env.DATABASE_URL).$unscoped(
  'verify script: inspects rows of the studios it made, from outside the API',
);

try {
  const alice = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-crm');
  const bob = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-crm-other');
  const email = `couple-${Date.now()}@example.test`;

  // --- Alice's records ---
  const made = await call<EnquiryResponse>(alice, '/enquiries', 'POST', {
    name: 'Priya & Arjun',
    email: email.toUpperCase(),
    eventType: 'Wedding',
    eventDate: '2027-02-14',
  });
  check(made.status === 201, 'a studio enters an enquiry (201)');
  const enquiryId = made.body.enquiry.id;
  check(made.body.enquiry.email === email, 'its email is kept in lower case');
  check(made.body.enquiry.eventDate === '2027-02-14', 'its day comes back as the same day');

  const ravi = await call<PhotographerResponse>(alice, '/team', 'POST', { name: 'Ravi' });
  check(ravi.status === 201, 'the owner adds a photographer to the team (201)');
  const raviId = ravi.body.photographer.id;

  // --- Converting ---
  const existing = await prisma.client.create({
    data: {
      companyId: (await prisma.enquiry.findUniqueOrThrow({ where: { id: enquiryId } })).companyId,
      name: 'Priya (from the gallery)',
      email,
    },
  });
  const [first, second] = await Promise.all([
    call<ConvertEnquiryResponse>(alice, `/enquiries/${enquiryId}/convert`, 'POST', {}),
    call<ConvertEnquiryResponse>(alice, `/enquiries/${enquiryId}/convert`, 'POST', {}),
  ]);
  const statuses = [first.status, second.status].sort();
  check(
    statuses[0] === 201 && statuses[1] === 409,
    `two conversions at the same moment: one books (201), the other answers 409 (got ${statuses.join(', ')})`,
  );
  const converted = first.status === 201 ? first.body : second.body;
  const projectId = converted.project.id;
  check(converted.enquiry.status === 'BOOKED', 'the enquiry is now BOOKED');
  check(converted.enquiry.projectId === projectId, 'the enquiry points to its project');
  check(converted.project.enquiryId === enquiryId, 'the project points to its enquiry');
  check(
    converted.project.client?.id === existing.id,
    'the client with the same email in the studio is reused, not made again',
  );
  check(
    converted.project.name === 'Priya & Arjun, Wedding',
    'the project is named after the enquiry',
  );
  check(converted.project.date === '2027-02-14', 'the project takes the day of the enquiry');
  check(
    (await prisma.project.count({ where: { enquiryId } })) === 1,
    'only one project exists for the enquiry',
  );
  const again = await call(alice, `/enquiries/${enquiryId}/convert`, 'POST', {});
  check(again.status === 409, 'converting it again answers 409');
  const relabel = await call(alice, `/enquiries/${enquiryId}`, 'PATCH', { status: 'LOST' });
  check(relabel.status === 409, 'a booked enquiry cannot be set back by hand (409)');

  const noEmail = await call<EnquiryResponse>(alice, '/enquiries', 'POST', { name: 'Meera' });
  const fresh = await call<ConvertEnquiryResponse>(
    alice,
    `/enquiries/${noEmail.body.enquiry.id}/convert`,
    'POST',
    { projectName: 'Meera, newborn' },
  );
  check(
    fresh.status === 201 &&
      fresh.body.project.name === 'Meera, newborn' &&
      fresh.body.project.client !== null &&
      fresh.body.project.client.id !== existing.id,
    'an enquiry with no email gets a new client, and the project the name given',
  );

  // --- Events and photos ---
  const haldi = await call<EventResponse>(alice, `/projects/${projectId}/events`, 'POST', {
    name: 'Haldi',
    date: '2027-02-13',
    photographers: [{ photographerId: raviId, role: 'Lead' }],
  });
  check(
    haldi.status === 201 && haldi.body.event.photographers[0]?.role === 'Lead',
    'an event is added to the project, with Ravi as lead',
  );
  const eventId = haldi.body.event.id;
  const detail = await call<ProjectResponse>(alice, `/projects/${projectId}`);
  check(
    detail.body.project.events.length === 1 &&
      detail.body.project.events[0]?.photographers[0]?.id === raviId,
    'the project comes with its events and who shoots them',
  );

  const maker = createTestPhotoMaker();
  const path = join(folder, 'haldi.jpg');
  await maker.jpeg(path);
  const imageId = await uploadSmallFile(alice, path, projectId);
  const tagged = await call(alice, `/images/${imageId}`, 'PATCH', { eventId });
  check(tagged.status === 200, 'a photo is put under the event');
  check(
    (await prisma.image.findUniqueOrThrow({ where: { id: imageId } })).eventId === eventId,
    'the database has the photo under the event',
  );
  const projectPhotos = await call<{ items: { id: string }[] }>(
    alice,
    `/images?projectId=${projectId}`,
  );
  check(
    projectPhotos.body.items.length === 1 && projectPhotos.body.items[0]?.id === imageId,
    "the library filtered by project lists the project's photo",
  );

  // --- Bob tries everything of Alice's ---
  const bobEvent = await call<PhotographerResponse>(bob, '/team', 'POST', { name: 'Sam' });
  const bobProject = await call<ConvertEnquiryResponse>(
    bob,
    `/enquiries/${(await call<EnquiryResponse>(bob, '/enquiries', 'POST', { name: 'Bob client' })).body.enquiry.id}/convert`,
    'POST',
  );
  const bobProjectId = bobProject.body.project.id;
  const bobOwnEvent = await call<EventResponse>(bob, `/projects/${bobProjectId}/events`, 'POST', {
    name: 'Reception',
  });

  const attempts: [string, Promise<{ status: number }>][] = [
    ['read the enquiry', call(bob, `/enquiries/${enquiryId}`)],
    ['change the enquiry', call(bob, `/enquiries/${enquiryId}`, 'PATCH', { name: 'x' })],
    ['convert the enquiry', call(bob, `/enquiries/${noEmail.body.enquiry.id}/convert`, 'POST')],
    ['read the project', call(bob, `/projects/${projectId}`)],
    ['change the project', call(bob, `/projects/${projectId}`, 'PATCH', { name: 'x' })],
    [
      'add an event to the project',
      call(bob, `/projects/${projectId}/events`, 'POST', { name: 'x' }),
    ],
    ['change the event', call(bob, `/events/${eventId}`, 'PATCH', { name: 'x' })],
    ['delete the event', call(bob, `/events/${eventId}`, 'DELETE')],
    ['change the photographer', call(bob, `/team/${raviId}`, 'PATCH', { active: false })],
    ['move the photo', call(bob, `/images/${imageId}`, 'PATCH', { eventId: null })],
    [
      'move the photo into its project',
      call(bob, `/images/${imageId}`, 'PATCH', { projectId: bobProjectId }),
    ],
    ['delete the project', call(bob, `/projects/${projectId}`, 'DELETE')],
  ];
  for (const [what, attempt] of attempts) {
    const { status } = await attempt;
    check(status === 404, `another studio cannot ${what} (404, got ${status})`);
  }
  const lists = await Promise.all([
    call<EnquiryListResponse>(bob, '/enquiries'),
    call<{ items: { id: string }[] }>(bob, '/projects'),
    call<{ items: { id: string }[] }>(bob, '/team'),
  ]);
  const bobsView = await call<{ items: { id: string }[] }>(bob, `/images?projectId=${projectId}`);
  check(
    bobsView.body.items.length === 0,
    'another studio filtering by this project sees none of its photos',
  );
  const seen = lists.flatMap((list) => list.body.items.map((item) => item.id));
  check(
    ![enquiryId, projectId, raviId].some((id) => seen.includes(id)),
    "another studio's lists show none of these records",
  );
  const borrow = await call(bob, `/events/${bobOwnEvent.body.event.id}`, 'PATCH', {
    photographers: [{ photographerId: raviId }],
  });
  check(borrow.status === 400, "another studio cannot put this studio's photographer on its event");
  const cross = await call(alice, `/images/${imageId}`, 'PATCH', {
    eventId: bobOwnEvent.body.event.id,
  });
  check(cross.status === 400, "a photo cannot be put under another studio's event");
  const bulkCross = await call<{ moved: number }>(alice, '/images/move', 'POST', {
    imageIds: [imageId],
    projectId: bobProjectId,
  });
  check(bulkCross.status === 404, "photos cannot be moved into another studio's project (404)");
  const bobsBulk = await call<{ moved: number }>(bob, '/images/move', 'POST', {
    imageIds: [imageId],
    projectId: bobProjectId,
  });
  check(
    bobsBulk.status === 200 &&
      bobsBulk.body.moved === 0 &&
      (await prisma.image.findUniqueOrThrow({ where: { id: imageId } })).projectId === projectId,
    "another studio's move skips this studio's photo (moved 0, nothing changed)",
  );

  // --- Moving photos between projects ---
  const meeraProjectId = fresh.body.project.id;
  const notHere = await call(alice, `/images/${imageId}`, 'PATCH', {
    projectId: meeraProjectId,
    eventId,
  });
  check(notHere.status === 400, 'a photo cannot be put under an event of a project it is not in');
  const link = await call<{ share: { id: string } }>(alice, '/shares', 'POST', {
    projectId,
    name: 'Haldi preview',
    imageIds: [imageId],
    expiresInDays: 30,
    downloads: [],
  });
  check(link.status === 201, "a link is made from the project's photo");
  const blocked = await call<{ links: string[] }>(alice, '/images/move', 'POST', {
    imageIds: [imageId],
    projectId: meeraProjectId,
  });
  check(
    blocked.status === 409 && blocked.body.links.join() === 'Haldi preview',
    'a photo in a link of its project cannot move (409, names the link)',
  );
  const stillBlocked = await call(alice, `/images/${imageId}`, 'PATCH', {
    projectId: meeraProjectId,
  });
  check(stillBlocked.status === 409, 'nor one at a time (409)');
  check(
    (await prisma.image.findUniqueOrThrow({ where: { id: imageId } })).projectId === projectId,
    'the refused move changed nothing',
  );
  await call(alice, `/shares/${link.body.share.id}/revoke`, 'POST');
  const moved = await call<{ moved: number }>(alice, '/images/move', 'POST', {
    imageIds: [imageId],
    projectId: meeraProjectId,
  });
  const afterMove = await prisma.image.findUniqueOrThrow({ where: { id: imageId } });
  check(
    moved.status === 200 &&
      moved.body.moved === 1 &&
      afterMove.projectId === meeraProjectId &&
      afterMove.eventId === null,
    "once the link is off the photo moves, and leaves its old project's event",
  );
  const blockedDelete = await call<{ photoCount: number }>(
    alice,
    `/projects/${meeraProjectId}`,
    'DELETE',
  );
  check(
    blockedDelete.status === 409 && blockedDelete.body.photoCount === 1,
    'a project with photos cannot be deleted (409, with the photo count)',
  );
  const back = await call<{ image: { projectId: string; eventId: string | null } }>(
    alice,
    `/images/${imageId}`,
    'PATCH',
    { projectId, eventId },
  );
  check(
    back.status === 200 &&
      back.body.image.projectId === projectId &&
      back.body.image.eventId === eventId,
    'a photo moves back and under an event of its new project in one change',
  );
  const emptied = await call(alice, `/projects/${meeraProjectId}`, 'DELETE');
  check(emptied.status === 204, 'an empty project can be deleted (204)');
  check(
    (await call(alice, `/projects/${meeraProjectId}`)).status === 404,
    'a deleted project is not found any more',
  );
  check(bobEvent.status === 201, 'the other studio has its own team');

  const ravisNow = await prisma.photographer.findUniqueOrThrow({ where: { id: raviId } });
  const eventNow = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
  check(
    ravisNow.active && eventNow.name === 'Haldi' && eventNow.deletedAt === null,
    'none of those attempts changed anything',
  );

  // --- Team and deletes ---
  const off = await call<PhotographerResponse>(alice, `/team/${raviId}`, 'PATCH', {
    active: false,
  });
  check(off.status === 200 && !off.body.photographer.active, 'the owner takes Ravi off the team');
  const reception = await call(alice, `/projects/${projectId}/events`, 'POST', {
    name: 'Reception',
    photographers: [{ photographerId: raviId }],
  });
  check(reception.status === 400, 'someone off the team cannot be put on a new event');
  const keep = await call(alice, `/events/${eventId}`, 'PATCH', {
    notes: 'Bring the long lens',
    photographers: [{ photographerId: raviId, role: 'Lead' }],
  });
  check(keep.status === 200, 'but stays on an event they were already on');

  const removed = await call(alice, `/events/${eventId}`, 'DELETE');
  check(removed.status === 204, 'the studio deletes the event (204)');
  check(
    (await call(alice, `/events/${eventId}`, 'PATCH', { name: 'x' })).status === 404,
    'a deleted event cannot be changed (404)',
  );
  const afterDelete = await call<ProjectResponse>(alice, `/projects/${projectId}`);
  check(afterDelete.body.project.events.length === 0, 'the project no longer lists it');
  check(
    (await prisma.image.findUniqueOrThrow({ where: { id: imageId } })).eventId === null,
    'its photo is no longer under any event',
  );
  check(
    (await prisma.event.findFirst({ where: { id: eventId } })) === null &&
      (await prisma.$withDeleted().event.count({ where: { id: eventId } })) === 1,
    'the database client skips the deleted event unless asked for deleted rows',
  );

  // --- Confirming a deal with its first event, and double booking ---
  const kiran = await call<PhotographerResponse>(alice, '/team', 'POST', {
    name: 'Kiran',
    professions: ['VIDEOGRAPHER', 'DRONE'],
  });
  const kiranId = kiran.body.photographer.id;
  check(
    kiran.status === 201 && kiran.body.photographer.professions.join() === 'VIDEOGRAPHER,DRONE',
    'a person is added with what they do',
  );
  const newEnquiry = async (name: string) =>
    (await call<EnquiryResponse>(alice, '/enquiries', 'POST', { name })).body.enquiry.id;
  const firstEnquiry = await newEnquiry('Meera & Kabir');
  const dealed = await call<ConvertEnquiryResponse>(
    alice,
    `/enquiries/${firstEnquiry}/convert`,
    'POST',
    {
      client: {
        name: 'Meera Rao',
        email: `meera-${Date.now()}@example.test`,
        phone: '+91 90000 00001',
      },
      firstEvent: {
        name: 'Sangeet',
        date: '2027-03-10',
        days: 2,
        photographers: [{ photographerId: kiranId, role: 'Video' }],
      },
    },
  );
  const sangeet = dealed.body.project?.events[0];
  check(
    dealed.status === 201 &&
      dealed.body.project.client?.name === 'Meera Rao' &&
      dealed.body.project.client.phone === '+91 90000 00001' &&
      sangeet?.name === 'Sangeet' &&
      sangeet.photographers[0]?.role === 'Video',
    'confirming a deal makes the client, the project and its first event with the team, at once',
  );
  const dealProject = dealed.body.project.id;

  const secondEnquiry = await newEnquiry('Rohan Iyer');
  const clashing = await call<{ error: string; clashes: { event: { name: string } }[] }>(
    alice,
    `/enquiries/${secondEnquiry}/convert`,
    'POST',
    {
      firstEvent: {
        name: 'Engagement',
        date: '2027-03-11',
        photographers: [{ photographerId: kiranId }],
      },
    },
  );
  const untouched = await prisma.enquiry.findUnique({
    where: { id: secondEnquiry },
    select: { status: true, project: { select: { id: true } } },
  });
  check(
    clashing.status === 409 &&
      clashing.body.clashes[0]?.event.name === 'Sangeet' &&
      untouched?.status === 'NEW' &&
      untouched.project === null,
    'a deal whose first event double-books someone is refused with the clash (409), and saves nothing',
  );
  const anyway = await call<ConvertEnquiryResponse>(
    alice,
    `/enquiries/${secondEnquiry}/convert`,
    'POST',
    {
      firstEvent: {
        name: 'Engagement',
        date: '2027-03-11',
        photographers: [{ photographerId: kiranId }],
      },
      allowDoubleBooking: true,
    },
  );
  check(anyway.status === 201, '"Add anyway" books it (201)');

  const dayBefore = await call<EventResponse>(alice, `/projects/${dealProject}/events`, 'POST', {
    name: 'Mehndi',
    date: '2027-03-09',
    photographers: [{ photographerId: kiranId }],
  });
  check(dayBefore.status === 201, 'the day before a two-day event is not a clash');
  const overlapping = await call(alice, `/projects/${dealProject}/events`, 'POST', {
    name: 'Mehndi again',
    date: '2027-03-09',
    days: 2,
    photographers: [{ photographerId: kiranId }],
  });
  check(overlapping.status === 409, 'an event that runs into another of theirs is a clash (409)');
  const longer = await call(alice, `/events/${dayBefore.body.event.id}`, 'PATCH', { days: 3 });
  const mehndi = await prisma.event.findUnique({
    where: { id: dayBefore.body.event.id },
    select: { days: true },
  });
  check(
    longer.status === 409 && mehndi?.days === 1,
    'lengthening an event into a clash is refused and changes nothing',
  );

  const kiranEvents = await call<{
    events: { name: string; clashesWith: { name: string }[] }[];
  }>(alice, `/team/${kiranId}/events`);
  const byName = new Map(kiranEvents.body.events.map((event) => [event.name, event]));
  check(
    kiranEvents.status === 200 &&
      kiranEvents.body.events.map((event) => event.name).join() === 'Mehndi,Sangeet,Engagement' &&
      byName
        .get('Sangeet')
        ?.clashesWith.map((other) => other.name)
        .join() === 'Engagement' &&
      byName.get('Mehndi')?.clashesWith.length === 0,
    "a person's coming events are listed soonest first, with the ones that share a day marked",
  );
  check(
    (await call(bob, `/team/${kiranId}/events`)).status === 404,
    "another studio cannot read this studio's person's events (404)",
  );

  // --- Pages ---
  // Counted from what the studio already has, so the checks above can add enquiries freely.
  const { companyId } = await prisma.enquiry.findUniqueOrThrow({
    where: { id: enquiryId },
    select: { companyId: true },
  });
  const before = await prisma.enquiry.count({ where: { companyId, deletedAt: null } });
  const bookedBefore = await prisma.enquiry.count({
    where: { companyId, deletedAt: null, status: 'BOOKED' },
  });
  for (let index = 0; index < 52; index += 1) {
    await call(alice, '/enquiries', 'POST', { name: `Page test ${index}` });
  }
  const page1 = await call<EnquiryListResponse>(alice, '/enquiries');
  const page2 = await call<EnquiryListResponse>(
    alice,
    `/enquiries?cursor=${page1.body.nextCursor}`,
  );
  const ids = [...page1.body.items, ...page2.body.items].map((item) => item.id);
  check(
    page1.body.items.length === 50 &&
      page2.body.items.length === before + 52 - 50 &&
      page2.body.nextCursor === null &&
      new Set(ids).size === before + 52,
    'the enquiry list comes in pages of 50, newest first, with no row twice',
  );
  const booked = await call<EnquiryListResponse>(alice, '/enquiries?status=BOOKED');
  check(
    booked.body.items.length === bookedBefore &&
      bookedBefore > 0 &&
      booked.body.items.every((item) => item.status === 'BOOKED'),
    'the list filters by status',
  );
} finally {
  await prisma.$disconnect();
  await rm(folder, { recursive: true, force: true });
}

if (failed) {
  console.error('\nCRM verification failed.');
  process.exit(1);
}
console.log('\nCRM verification passed.');
