// Proves the CRM rules through the real API and database: one studio cannot read or change another's
// enquiries, clients, projects, events, team or photos; converting an enquiry books it exactly once
// (also when the browser sends it twice); every edit sends the version it read; status moves go
// through the state helpers; and the invariants hold in the rows themselves:
//   I1  every foreign key points to the same studio    I2  instalments add up to the total
//   I6  an event is in its project's studio            I10 one booking per person per event
//   I11 convert runs once                              I17 actor fields are set
//   I18 a cancelled event never clashes                I19 team changes are never blocked by dates
//   pnpm verify:crm
// The API must be running (pnpm dev starts it). Each run leaves two throwaway test users and
// studios, with a few enquiries, projects, events, photographers and one small photo, in your local
// database.
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnv } from '@shotroom/config';
import { createPrismaClient } from '@shotroom/db';
import type {
  ClientResponse,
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

async function call<T>(
  client: Client,
  path: string,
  method = 'GET',
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const response = await client.call(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    replay: response.headers.get('idempotent-replay') === 'true',
    body: (text ? JSON.parse(text) : null) as T,
  };
}

const key = () => `verify-${randomUUID()}`;
const lakh = (rupees: number) => rupees * 100_000 * 100;

const folder = await mkdtemp(join(tmpdir(), 'shotroom-verify-crm-'));
const prisma = createPrismaClient(env.DATABASE_URL).$unscoped(
  'verify script: inspects rows of the studios it made, from outside the API',
);

try {
  const alice = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-crm');
  const bob = await signUpWithStudio(api, env.WEB_ORIGIN[0], 'verify-crm-other');
  const email = `couple-${Date.now()}@example.test`;

  // --- Enquiries: fields, versions and status moves ---
  const made = await call<EnquiryResponse>(alice, '/enquiries', 'POST', {
    name: 'Priya & Arjun',
    email: email.toUpperCase(),
    phone: '98765 43210',
    source: 'INSTAGRAM',
    eventType: 'Wedding',
    eventDate: '2027-02-14',
    requestedDates: '13 to 15 Feb',
    quoteAmountPaise: lakh(3),
    followUpAt: '2027-01-05',
  });
  check(made.status === 201, 'a studio enters an enquiry (201)');
  const enquiryId = made.body.enquiry.id;
  check(
    made.body.enquiry.email === email &&
      made.body.enquiry.phone === '+919876543210' &&
      made.body.enquiry.source === 'INSTAGRAM' &&
      made.body.enquiry.quoteAmountPaise === lakh(3) &&
      made.body.enquiry.followUpAt === '2027-01-05' &&
      made.body.enquiry.version === 1,
    'it keeps the email in lower case, the phone as +91, the source, quote and follow-up day, at version 1',
  );
  const { companyId } = await prisma.enquiry.findUniqueOrThrow({
    where: { id: enquiryId },
    select: { companyId: true },
  });
  const aliceMember = await prisma.membership.findFirstOrThrow({ where: { companyId } });

  const talking = await call<EnquiryResponse>(alice, `/enquiries/${enquiryId}/status`, 'POST', {
    version: 1,
    status: 'TALKING',
  });
  check(
    talking.status === 200 &&
      talking.body.enquiry.status === 'TALKING' &&
      talking.body.enquiry.version === 2,
    'the enquiry moves to TALKING through POST /status, and its version goes up',
  );
  const stale = await call<{ current: { enquiry: { version: number } } }>(
    alice,
    `/enquiries/${enquiryId}`,
    'PATCH',
    { version: 1, name: 'Old tab' },
  );
  check(
    stale.status === 409 && stale.body.current.enquiry.version === 2,
    'an edit with the version read before answers 409 with the current enquiry',
  );
  const lostNoReason = await call(alice, `/enquiries/${enquiryId}/status`, 'POST', {
    version: 2,
    status: 'NOT_BOOKED',
  });
  check(lostNoReason.status === 400, 'NOT_BOOKED needs a reason (400)');
  const byHand = await call(alice, `/enquiries/${enquiryId}/status`, 'POST', {
    version: 2,
    status: 'BOOKED',
  });
  check(byHand.status === 400, 'BOOKED cannot be set by hand: Confirm deal does that (400)');
  const statusLine = await prisma.activityEvent.findFirst({
    where: { companyId, kind: 'enquiry.status_changed' },
    select: { payload: true },
  });
  check(
    JSON.stringify(statusLine?.payload).includes('"to":"TALKING"'),
    'the status change is in the activity log',
  );

  const ravi = await call<PhotographerResponse>(alice, '/team', 'POST', {
    name: 'Ravi',
    professions: ['PHOTOGRAPHER'],
  });
  check(ravi.status === 201, 'the owner adds a photographer to the team (201)');
  const raviId = ravi.body.photographer.id;
  const asha = await call<PhotographerResponse>(alice, '/team', 'POST', {
    name: 'Asha',
    professions: ['PHOTOGRAPHER', 'EDITOR'],
  });
  const ashaId = asha.body.photographer.id;
  check(
    (await call(alice, '/team', 'POST', { name: 'Nobody' })).status === 400,
    'a team member needs at least one profession (400)',
  );

  // --- Confirm deal: refused plans save nothing ---
  const existing = await prisma.client.create({
    data: { companyId, name: 'Priya (from the gallery)', email },
  });
  const deal = {
    project: { totalPaise: lakh(3), deliveryDueDate: '2027-04-15' },
    firstEvent: { name: 'Wedding', dateFrom: '2027-02-14', dateTo: '2027-02-15' },
    team: [
      { photographerId: raviId, role: 'LEAD' },
      { photographerId: ashaId, role: 'SECOND_SHOOTER' },
    ],
    instalments: [
      { number: 1, dueDate: '2027-01-01', amountPaise: lakh(1) },
      { number: 2, dueDate: '2027-02-01', amountPaise: lakh(1) },
      { number: 3, dueDate: '2027-03-01', amountPaise: lakh(1) },
    ],
  };
  const mismatch = await call<{ totalPaise: number; planPaise: number }>(
    alice,
    `/enquiries/${enquiryId}/convert`,
    'POST',
    { ...deal, instalments: deal.instalments.slice(0, 2) },
  );
  check(
    mismatch.status === 400 &&
      mismatch.body.planPaise === lakh(2) &&
      (await prisma.project.count({ where: { enquiryId } })) === 0 &&
      (await prisma.enquiry.findUniqueOrThrow({ where: { id: enquiryId } })).status === 'TALKING',
    'I2: a plan that does not add up to the total is refused (400) and saves nothing',
  );

  // --- Confirm deal: twice at once, and twice with one Idempotency-Key ---
  const [first, second] = await Promise.all([
    call<ConvertEnquiryResponse>(alice, `/enquiries/${enquiryId}/convert`, 'POST', deal),
    call<ConvertEnquiryResponse>(alice, `/enquiries/${enquiryId}/convert`, 'POST', deal),
  ]);
  const statuses = [first.status, second.status].sort();
  check(
    statuses[0] === 201 && statuses[1] === 409,
    `I11: two conversions at the same moment: one books (201), the other answers 409 (got ${statuses.join(', ')})`,
  );
  const converted = first.status === 201 ? first.body : second.body;
  const projectId = converted.project.id;
  check(converted.enquiry.status === 'BOOKED', 'the enquiry is now BOOKED');
  check(converted.enquiry.convertedProjectId === projectId, 'the enquiry points to its project');
  check(converted.project.enquiryId === enquiryId, 'the project points to its enquiry');
  check(
    converted.project.client?.id === existing.id,
    'the client with the same email in the studio is reused, not made again',
  );
  check(
    converted.project.name === 'Priya & Arjun, Wedding',
    'the project is named after the enquiry',
  );
  check(
    converted.project.weddingDate === '2027-02-14' &&
      converted.project.totalPaise === lakh(3) &&
      converted.project.deliveryDueDate === '2027-04-15' &&
      converted.project.status === 'CONFIRMED' &&
      converted.project.deliveryStatus === 'AWAITING_EVENT',
    'the project takes the first day, the total and the delivery day, CONFIRMED and awaiting the event',
  );
  check(
    converted.project.retainUntil === '2027-03-17',
    'photos are kept until 30 days after the last event day (15 Feb + 30)',
  );
  const wedding = converted.project.events[0];
  check(
    wedding?.dateFrom === '2027-02-14' &&
      wedding.dateTo === '2027-02-15' &&
      wedding.photographers
        .map((p) => `${p.name}:${p.role}`)
        .sort()
        .join() === 'Asha:SECOND_SHOOTER,Ravi:LEAD',
    'the first event runs two days with two photographers in their roles',
  );
  check(
    converted.project.instalments.map((item) => item.amountPaise).join() ===
      [lakh(1), lakh(1), lakh(1)].join() && converted.project.paidPaise === 0,
    'the three instalments are saved, nothing paid yet',
  );
  check(
    (await prisma.project.count({ where: { enquiryId } })) === 1,
    'I11: only one project exists for the enquiry',
  );
  const again = await call(alice, `/enquiries/${enquiryId}/convert`, 'POST', {});
  check(again.status === 409, 'converting it again answers 409');

  const meera = await call<EnquiryResponse>(alice, '/enquiries', 'POST', { name: 'Meera' });
  const meeraKey = key();
  const meeraDeal = { project: { name: 'Meera, newborn' } };
  const [once, twice] = [
    await call<ConvertEnquiryResponse>(
      alice,
      `/enquiries/${meera.body.enquiry.id}/convert`,
      'POST',
      meeraDeal,
      { 'idempotency-key': meeraKey },
    ),
    await call<ConvertEnquiryResponse>(
      alice,
      `/enquiries/${meera.body.enquiry.id}/convert`,
      'POST',
      meeraDeal,
      { 'idempotency-key': meeraKey },
    ),
  ];
  check(
    once.status === 201 &&
      twice.status === 201 &&
      twice.replay &&
      twice.body.project.id === once.body.project.id,
    'the same Idempotency-Key and body get the first answer again (201, replayed)',
  );
  const otherBody = await call(
    alice,
    `/enquiries/${meera.body.enquiry.id}/convert`,
    'POST',
    { project: { name: 'Something else' } },
    { 'idempotency-key': meeraKey },
  );
  check(otherBody.status === 422, 'the same key with another body answers 422');
  check(
    once.body.project.name === 'Meera, newborn' &&
      once.body.project.client !== null &&
      once.body.project.client.id !== existing.id,
    'an enquiry with no email gets a new client, and the project the name given',
  );
  const meeraProjectId = once.body.project.id;

  // --- Invariants in the rows ---
  const projectRow = await prisma.project.findUniqueOrThrow({
    where: { id: projectId },
    include: {
      client: true,
      enquiry: true,
      instalments: true,
      events: { include: { photographers: { include: { photographer: true } } } },
    },
  });
  const companies = new Set([
    projectRow.companyId,
    projectRow.client?.companyId,
    projectRow.enquiry?.companyId,
    ...projectRow.instalments.map((item) => item.companyId),
    ...projectRow.events.flatMap((item) => [
      item.companyId,
      ...item.photographers.flatMap((link) => [link.companyId, link.photographer.companyId]),
    ]),
  ]);
  check(
    companies.size === 1 && companies.has(companyId),
    'I1 and I6: the client, enquiry, instalments, events and bookings all belong to the same studio',
  );
  check(
    projectRow.instalments.reduce((sum, item) => sum + item.amountPaise, 0) ===
      projectRow.totalPaise,
    'I2: the saved instalments add up to the total',
  );
  check(
    projectRow.createdById === aliceMember.id &&
      projectRow.updatedById === aliceMember.id &&
      projectRow.events.every((item) => item.createdById === aliceMember.id) &&
      projectRow.instalments.every((item) => item.createdById === aliceMember.id) &&
      projectRow.enquiry?.updatedById === aliceMember.id,
    'I17: the project, its event, its instalments and the enquiry name who wrote them',
  );
  const weddingRow = projectRow.events[0]!;
  let duplicateRefused = false;
  try {
    await prisma.eventPhotographer.create({
      data: { companyId, eventId: weddingRow.id, photographerId: raviId, role: 'OTHER' },
    });
  } catch {
    duplicateRefused = true;
  }
  check(
    duplicateRefused,
    'I10: the database refuses a second booking of the same person on an event',
  );
  const kinds = (
    await prisma.activityEvent.findMany({
      where: { companyId, projectId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { kind: true },
    })
  ).map((row) => row.kind);
  check(
    ['deal.confirmed', 'event.added', 'instalments.set'].every((kind) => kinds.includes(kind)),
    'confirming the deal logs the deal, the event and the instalment plan',
  );

  // --- Projects: versions, instalments, delivery and completing ---
  const projectStale = await call(alice, `/projects/${projectId}`, 'PATCH', {
    version: converted.project.version + 5,
    notes: 'x',
  });
  check(projectStale.status === 409, 'a project edit with an old version answers 409');
  const notes = await call<ProjectResponse>(alice, `/projects/${projectId}`, 'PATCH', {
    version: converted.project.version,
    notes: 'Bride prefers candid shots',
  });
  check(notes.status === 200, 'a project edit with the version read is saved');
  let version = notes.body.project.version;

  const plan = await call<ProjectResponse>(
    alice,
    `/projects/${projectId}/instalments`,
    'PUT',
    {
      version,
      totalPaise: lakh(4),
      instalments: [
        { number: 1, dueDate: '2027-01-01', amountPaise: lakh(2) },
        { number: 2, dueDate: '2027-03-01', amountPaise: lakh(2) },
      ],
    },
    { 'idempotency-key': key() },
  );
  check(
    plan.status === 200 &&
      plan.body.project.totalPaise === lakh(4) &&
      plan.body.project.instalments.length === 2,
    'the instalment plan and the total are replaced together',
  );
  version = plan.body.project.version;
  const badPlan = await call(alice, `/projects/${projectId}/instalments`, 'PUT', {
    version,
    instalments: [{ number: 1, dueDate: '2027-01-01', amountPaise: lakh(1) }],
  });
  check(
    badPlan.status === 400,
    'I2: a new plan that does not add up to the total is refused (400)',
  );

  const completeEarly = await call(alice, `/projects/${projectId}`, 'PATCH', {
    version,
    status: 'COMPLETED',
  });
  check(completeEarly.status === 409, 'a project cannot be completed before it is delivered (409)');

  // --- Events and photos: uploading moves the delivery on ---
  const haldi = await call<EventResponse>(alice, `/projects/${projectId}/events`, 'POST', {
    name: 'Haldi',
    dateFrom: '2027-02-13',
    photographers: [{ photographerId: raviId, role: 'LEAD' }],
  });
  check(
    haldi.status === 201 &&
      haldi.body.event.dateTo === '2027-02-13' &&
      haldi.body.event.photographers[0]?.role === 'LEAD' &&
      haldi.body.event.version === 1,
    'an event with one day is added, with Ravi as lead',
  );
  const eventId = haldi.body.event.id;

  const maker = createTestPhotoMaker();
  const path = join(folder, 'haldi.jpg');
  await maker.jpeg(path);
  const imageId = await uploadSmallFile(alice, path, projectId, { eventId });
  check(
    (await prisma.image.findUniqueOrThrow({ where: { id: imageId } })).eventId === eventId,
    'a photo is uploaded under the event',
  );
  const afterUpload = await call<ProjectResponse>(alice, `/projects/${projectId}`);
  check(
    afterUpload.body.project.deliveryStatus === 'PHOTOS_IN',
    'the first photo moves the delivery to PHOTOS_IN by itself',
  );
  version = afterUpload.body.project.version;
  const projectPhotos = await call<{ items: { id: string }[] }>(
    alice,
    `/images?projectId=${projectId}`,
  );
  check(
    projectPhotos.body.items.length === 1 && projectPhotos.body.items[0]?.id === imageId,
    "the library filtered by project lists the project's photo",
  );

  // --- Bob tries everything of Alice's ---
  const sam = await call<PhotographerResponse>(bob, '/team', 'POST', {
    name: 'Sam',
    professions: ['VIDEOGRAPHER'],
  });
  const bobEnquiry = await call<EnquiryResponse>(bob, '/enquiries', 'POST', { name: 'Bob client' });
  const bobProject = await call<ConvertEnquiryResponse>(
    bob,
    `/enquiries/${bobEnquiry.body.enquiry.id}/convert`,
    'POST',
    {},
  );
  const bobProjectId = bobProject.body.project.id;
  const bobOwnEvent = await call<EventResponse>(bob, `/projects/${bobProjectId}/events`, 'POST', {
    name: 'Reception',
  });
  const clientId = converted.project.client!.id;

  const attempts: [string, Promise<{ status: number }>][] = [
    ['read the enquiry', call(bob, `/enquiries/${enquiryId}`)],
    [
      'change the enquiry',
      call(bob, `/enquiries/${enquiryId}`, 'PATCH', { version: 1, name: 'x' }),
    ],
    [
      'move the enquiry',
      call(bob, `/enquiries/${meera.body.enquiry.id}/status`, 'POST', {
        version: 1,
        status: 'TALKING',
      }),
    ],
    ['convert the enquiry', call(bob, `/enquiries/${meera.body.enquiry.id}/convert`, 'POST', {})],
    ['read the client', call(bob, `/clients/${clientId}`)],
    ['change the client', call(bob, `/clients/${clientId}`, 'PATCH', { version: 1, notes: 'x' })],
    [
      'start a project for the client',
      call(bob, '/projects', 'POST', { clientId, project: { name: 'x' } }),
    ],
    ['read the project', call(bob, `/projects/${projectId}`)],
    ['change the project', call(bob, `/projects/${projectId}`, 'PATCH', { version, name: 'x' })],
    [
      'move the delivery',
      call(bob, `/projects/${projectId}/delivery`, 'PATCH', {
        version,
        deliveryStatus: 'DELIVERED',
      }),
    ],
    [
      'replace the instalment plan',
      call(bob, `/projects/${projectId}/instalments`, 'PUT', { version, instalments: [] }),
    ],
    [
      'add an event to the project',
      call(bob, `/projects/${projectId}/events`, 'POST', { name: 'x' }),
    ],
    ['change the event', call(bob, `/events/${eventId}`, 'PATCH', { version: 1, name: 'x' })],
    ['delete the event', call(bob, `/events/${eventId}?version=1`, 'DELETE')],
    [
      'change the photographer',
      call(bob, `/team/${raviId}`, 'PATCH', { version: 1, active: false }),
    ],
    ["read the photographer's clashes", call(bob, `/team/${raviId}/clashes`)],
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
    call<{ clients: { id: string }[] }>(bob, '/clients'),
  ]);
  const bobsView = await call<{ items: { id: string }[] }>(bob, `/images?projectId=${projectId}`);
  check(
    bobsView.body.items.length === 0,
    'another studio filtering by this project sees none of its photos',
  );
  const seen = lists.flatMap((list) =>
    ('items' in list.body ? list.body.items : list.body.clients).map((item) => item.id),
  );
  check(
    ![enquiryId, projectId, raviId, clientId].some((id) => seen.includes(id)),
    "another studio's lists show none of these records",
  );
  const bobEvent = bobOwnEvent.body.event;
  const borrow = await call(bob, `/events/${bobEvent.id}`, 'PATCH', {
    version: bobEvent.version,
    photographers: [{ photographerId: raviId }],
  });
  check(borrow.status === 400, "another studio cannot put this studio's photographer on its event");
  const cross = await call(alice, `/images/${imageId}`, 'PATCH', { eventId: bobEvent.id });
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
  check(sam.status === 201, 'the other studio has its own team');

  // --- Clients ---
  const clientRead = await call<ClientResponse>(alice, `/clients/${clientId}`);
  check(
    clientRead.status === 200 &&
      clientRead.body.client.projects.some((project) => project.id === projectId),
    'a client comes with their projects',
  );
  const clientEdit = await call<ClientResponse>(alice, `/clients/${clientId}`, 'PATCH', {
    version: clientRead.body.client.version,
    notes: 'Prefers WhatsApp',
  });
  check(
    clientEdit.status === 200 && clientEdit.body.client.notes === 'Prefers WhatsApp',
    "a client's notes are changed with the version read",
  );
  const clientStale = await call(alice, `/clients/${clientId}`, 'PATCH', {
    version: clientRead.body.client.version,
    notes: 'Old tab',
  });
  check(clientStale.status === 409, 'and an old version answers 409');
  const clientList = await call<{ clients: { id: string; projects: { id: string }[] }[] }>(
    alice,
    '/clients',
  );
  check(
    clientList.body.clients.find((item) => item.id === clientId)?.projects.length === 1,
    'the client list shows their projects',
  );
  const repeat = await call<ProjectResponse>(
    alice,
    '/projects',
    'POST',
    { clientId, project: { name: 'Priya & Arjun, first anniversary' } },
    { 'idempotency-key': key() },
  );
  check(
    repeat.status === 201 &&
      repeat.body.project.client?.id === clientId &&
      repeat.body.project.enquiryId === null,
    'New project from Clients starts another project for the same client (201)',
  );

  // --- Moving photos between projects, and the gallery being sent ---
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
  const sent = await call<ProjectResponse>(alice, `/projects/${projectId}`);
  check(
    sent.body.project.deliveryStatus === 'GALLERY_SENT',
    'sharing the gallery moves the delivery to GALLERY_SENT by itself',
  );
  version = sent.body.project.version;
  const blocked = await call<{ links: string[] }>(alice, '/images/move', 'POST', {
    imageIds: [imageId],
    projectId: meeraProjectId,
  });
  check(
    blocked.status === 409 && blocked.body.links.join() === 'Haldi preview',
    'a photo in a link of its project cannot move (409, names the link)',
  );
  await call(alice, `/shares/${link.body.share.id}/revoke`, 'POST');
  check(
    (await prisma.activityEvent.count({ where: { companyId, kind: 'share.revoked' } })) === 1,
    'turning the link off is in the activity log',
  );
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

  // --- Delivery: members move forward, only the owner moves back, then completing ---
  const ownerOnlyBack = await call(alice, `/projects/${projectId}/delivery`, 'PATCH', {
    version,
    deliveryStatus: 'PHOTOS_IN',
  });
  check(ownerOnlyBack.status === 409, 'moving the delivery back needs a reason (409)');
  const delivered = await call<ProjectResponse>(alice, `/projects/${projectId}/delivery`, 'PATCH', {
    version,
    deliveryStatus: 'DELIVERED',
  });
  check(
    delivered.status === 200 && delivered.body.project.deliveryStatus === 'DELIVERED',
    'the studio marks the photos delivered',
  );
  version = delivered.body.project.version;
  const completed = await call<ProjectResponse>(alice, `/projects/${projectId}`, 'PATCH', {
    version,
    status: 'COMPLETED',
  });
  check(
    completed.status === 200 && completed.body.project.status === 'COMPLETED',
    'the owner completes a delivered project',
  );
  check(
    (await prisma.activityEvent.count({
      where: { companyId, projectId, kind: 'delivery.changed' },
    })) === 3,
    'each delivery move (photos in, gallery sent, delivered) is in the activity log',
  );

  // --- Team: changes never blocked by event dates (I19), deletes need the version ---
  const off = await call<PhotographerResponse>(alice, `/team/${raviId}`, 'PATCH', {
    version: ravi.body.photographer.version,
    active: false,
  });
  check(
    off.status === 200 && !off.body.photographer.active,
    'I19: the owner takes Ravi off the team even though he is on coming events',
  );
  const reception = await call(alice, `/projects/${projectId}/events`, 'POST', {
    name: 'Reception',
    photographers: [{ photographerId: raviId }],
  });
  check(reception.status === 400, 'someone off the team cannot be put on a new event');
  const haldiNow = await call<ProjectResponse>(alice, `/projects/${projectId}`);
  const haldiVersion = haldiNow.body.project.events.find((item) => item.id === eventId)!.version;
  const removedStale = await call(
    alice,
    `/events/${eventId}?version=${haldiVersion + 3}`,
    'DELETE',
  );
  check(removedStale.status === 409, 'deleting an event with an old version answers 409');
  const removed = await call(alice, `/events/${eventId}?version=${haldiVersion}`, 'DELETE');
  check(removed.status === 204, 'the studio deletes the event with the version read (204)');
  check(
    (await prisma.image.findUniqueOrThrow({ where: { id: imageId } })).eventId === null,
    'its photo is no longer under any event',
  );
  check(
    (await prisma.event.findFirst({ where: { id: eventId } })) === null &&
      (await prisma.$withDeleted().event.count({ where: { id: eventId } })) === 1,
    'the database client skips the deleted event unless asked for deleted rows',
  );

  // --- Double booking, acknowledging it, and cancelled events (I18) ---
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
  const dealed = await call<ConvertEnquiryResponse>(
    alice,
    `/enquiries/${await newEnquiry('Meera & Kabir')}/convert`,
    'POST',
    {
      client: {
        name: 'Meera Rao',
        email: `meera-${Date.now()}@example.test`,
        phone: '90000 00001',
      },
      firstEvent: { name: 'Sangeet', dateFrom: '2027-03-10', dateTo: '2027-03-11' },
      team: [{ photographerId: kiranId, role: 'OTHER' }],
    },
  );
  check(
    dealed.status === 201 &&
      dealed.body.project.client?.phone === '+919000000001' &&
      dealed.body.project.events[0]?.photographers[0]?.role === 'OTHER',
    'confirming a deal makes the client, the project and its first event with the team, at once',
  );
  const dealProject = dealed.body.project.id;

  const secondEnquiry = await newEnquiry('Rohan Iyer');
  const engagement = {
    firstEvent: { name: 'Engagement', dateFrom: '2027-03-11' },
    team: [{ photographerId: kiranId, role: 'LEAD' }],
  };
  const clashing = await call<{ clashes: { event: { name: string } }[] }>(
    alice,
    `/enquiries/${secondEnquiry}/convert`,
    'POST',
    engagement,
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
    { ...engagement, acknowledgeClash: true },
  );
  check(anyway.status === 201, '"Add anyway" (acknowledgeClash) books it (201)');
  check(
    (await prisma.activityEvent.count({
      where: { companyId, projectId: anyway.body.project.id, kind: 'clash.accepted' },
    })) === 1,
    'the accepted clash is in the activity log',
  );

  const dayBefore = await call<EventResponse>(alice, `/projects/${dealProject}/events`, 'POST', {
    name: 'Mehndi',
    dateFrom: '2027-03-09',
    photographers: [{ photographerId: kiranId }],
  });
  check(dayBefore.status === 201, 'the day before a two-day event is not a clash');
  const overlapping = await call(alice, `/projects/${dealProject}/events`, 'POST', {
    name: 'Mehndi again',
    dateFrom: '2027-03-09',
    dateTo: '2027-03-10',
    photographers: [{ photographerId: kiranId }],
  });
  check(overlapping.status === 409, 'an event that runs into another of theirs is a clash (409)');
  const longer = await call(alice, `/events/${dayBefore.body.event.id}`, 'PATCH', {
    version: dayBefore.body.event.version,
    dateFrom: '2027-03-09',
    dateTo: '2027-03-11',
  });
  const mehndi = await prisma.event.findUniqueOrThrow({ where: { id: dayBefore.body.event.id } });
  check(
    longer.status === 409 && mehndi.dateTo?.toISOString().slice(0, 10) === '2027-03-09',
    'lengthening an event into a clash is refused and changes nothing',
  );

  const clashList = await call<{ clashes: { event: { name: string }; with: { name: string } }[] }>(
    alice,
    `/team/${kiranId}/clashes`,
  );
  check(
    clashList.status === 200 &&
      clashList.body.clashes.length === 1 &&
      [clashList.body.clashes[0]!.event.name, clashList.body.clashes[0]!.with.name]
        .sort()
        .join() === 'Engagement,Sangeet',
    "a person's clashes list the pair of events that share a day",
  );

  const sangeet = dealed.body.project.events[0]!;
  const cancelled = await call<EventResponse>(alice, `/events/${sangeet.id}`, 'PATCH', {
    version: sangeet.version,
    status: 'CANCELLED',
  });
  check(
    cancelled.status === 200 && cancelled.body.event.status === 'CANCELLED',
    'an event is cancelled with PATCH status CANCELLED',
  );
  const undo = await call(alice, `/events/${sangeet.id}`, 'PATCH', {
    version: cancelled.body.event.version,
    status: 'SCHEDULED',
  });
  check(undo.status === 409, 'a cancelled event stays cancelled (409)');
  const sameDays = await call(alice, `/projects/${dealProject}/events`, 'POST', {
    name: 'Sangeet, new date',
    dateFrom: '2027-03-10',
    photographers: [{ photographerId: kiranId }],
  });
  check(sameDays.status === 201, 'I18: a cancelled event never clashes: the same days book freely');
  const kiranEvents = await call<{
    events: { name: string; clashesWith: { name: string }[] }[];
  }>(alice, `/team/${kiranId}/events`);
  check(
    kiranEvents.status === 200 && !kiranEvents.body.events.some((item) => item.name === 'Sangeet'),
    "a person's coming events leave out the cancelled one",
  );
  check(
    (await call(bob, `/team/${kiranId}/events`)).status === 404,
    "another studio cannot read this studio's person's events (404)",
  );

  // --- Pages ---
  // Counted from what the studio already has, so the checks above can add enquiries freely.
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
  const filtered = await call<{ items: { id: string }[] }>(
    alice,
    `/projects?status=COMPLETED&deliveryStatus=DELIVERED`,
  );
  check(
    filtered.body.items.map((item) => item.id).join() === projectId,
    'the project list filters by status and delivery',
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
