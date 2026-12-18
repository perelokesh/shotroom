// The CRM routes without a database: what they accept, what they refuse, who may call them, and how
// each answer of the repos reaches the browser (versions, idempotency, state moves). Studio isolation
// and the convert rules live in the SQL, so they are proven against the real database by
// scripts/verify-crm.ts (pnpm verify:crm).
import { randomUUID } from 'node:crypto';
import type {
  ClientDetail,
  Enquiry,
  Photographer,
  ProjectDetail,
  ProjectEvent,
} from '@shotroom/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type CrmDeps } from './app';
import type { ClientRepo } from './clients';
import type { IdempotencyStore } from './idempotency';
import { IllegalMove } from './state';
import { fakeAccounts } from './test-doubles';

const NOW = '2026-12-15T10:00:00.000Z';
const ID = '0198f0e0-1234-7abc-8def-000000000001';
const KEY = 'deal-0198f0e0-0001';

const enquiry = (fields: Partial<Enquiry> = {}): Enquiry => ({
  id: ID,
  name: 'Priya & Arjun',
  email: null,
  phone: null,
  source: 'MANUAL',
  eventType: null,
  requestedDates: null,
  eventDate: null,
  location: null,
  message: null,
  quoteAmountPaise: null,
  followUpAt: null,
  status: 'NEW',
  lostReason: null,
  convertedProjectId: null,
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
  ...fields,
});

const project: ProjectDetail = {
  id: ID,
  name: 'Priya & Arjun, Wedding',
  status: 'CONFIRMED',
  deliveryStatus: 'AWAITING_EVENT',
  deliveryDueDate: null,
  weddingDate: null,
  totalPaise: 0,
  paidPaise: 0,
  retainUntil: null,
  notes: null,
  client: { id: ID, name: 'Priya & Arjun', email: null, phone: null },
  isImported: false,
  enquiryId: ID,
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
  events: [],
  instalments: [],
};

const event: ProjectEvent = {
  id: ID,
  projectId: ID,
  name: 'Haldi',
  dateFrom: '2027-02-13',
  dateTo: '2027-02-13',
  startTime: null,
  venue: null,
  notes: null,
  status: 'SCHEDULED',
  version: 1,
  photographers: [],
  createdAt: NOW,
  updatedAt: NOW,
};

const photographer: Photographer = {
  id: ID,
  name: 'Ravi',
  email: null,
  phone: null,
  professions: ['PHOTOGRAPHER'],
  active: true,
  version: 1,
  createdAt: NOW,
};

const client: ClientDetail = {
  id: ID,
  name: 'Priya & Arjun',
  email: 'priya@example.test',
  phone: null,
  notes: null,
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
  projects: [{ id: ID, name: 'Priya & Arjun, Wedding', weddingDate: null, status: 'CONFIRMED' }],
};

const clash = {
  photographer: { id: ID, name: 'Ravi' },
  event: { id: ID, name: 'Reception', dateFrom: '2027-02-13', dateTo: '2027-02-13' },
  project: { id: ID, name: 'Mehta wedding' },
};

/** Keeps answers in memory, like the idempotency table. */
function memoryIdempotency(): IdempotencyStore {
  const rows = new Map<string, { bodyHash: string; statusCode: number; response: unknown }>();
  return {
    find: async (companyId, scope, key) => rows.get(`${companyId}|${scope}|${key}`) ?? null,
    save: async ({ companyId, scope, key, bodyHash, statusCode, response }) => {
      const id = `${companyId}|${scope}|${key}`;
      if (rows.has(id)) return false;
      rows.set(id, { bodyHash, statusCode, response });
      return true;
    },
  };
}

type Answer<F extends (...args: never[]) => unknown> = Awaited<ReturnType<F>>;

/** Repos that write down every call and answer from `answers`, which a test may change. */
function recordingRepos() {
  const calls: { method: string; args: unknown[] }[] = [];
  const answers = {
    find: enquiry() as Enquiry | null,
    update: { kind: 'saved', row: enquiry() } as Answer<CrmDeps['enquiries']['update']>,
    status: { kind: 'saved', row: enquiry({ status: 'TALKING' }) } as Answer<
      CrmDeps['enquiries']['setStatus']
    >,
    convert: { kind: 'converted', enquiry: enquiry({ status: 'BOOKED' }), project } as Answer<
      CrmDeps['enquiries']['convert']
    >,
    project: project as ProjectDetail | null,
    projectChange: { kind: 'saved', row: project } as Answer<CrmDeps['projects']['update']>,
    instalments: { kind: 'saved', row: project } as Answer<CrmDeps['projects']['setInstalments']>,
    booking: { kind: 'booked', project } as Answer<CrmDeps['projects']['create']>,
    event: { kind: 'saved', row: event } as Answer<CrmDeps['events']['create']>,
    removed: { kind: 'saved', row: null } as Answer<CrmDeps['events']['remove']>,
    place: { kind: 'saved', images: [{ id: ID, projectId: ID, eventId: ID }] } as Answer<
      CrmDeps['events']['placeImages']
    >,
    projectRemoval: { kind: 'deleted' } as Answer<CrmDeps['projects']['remove']>,
    photographer: { kind: 'saved', row: photographer } as Answer<CrmDeps['team']['update']>,
    personEvents: [] as Answer<CrmDeps['team']['events']>,
    personClashes: [] as Answer<CrmDeps['team']['clashes']>,
    client: client as ClientDetail | null,
    clientChange: { kind: 'saved', row: client } as Answer<ClientRepo['update']>,
  };
  const record =
    <T>(method: string, answer: () => T) =>
    async (...args: unknown[]) => {
      calls.push({ method, args });
      return answer();
    };
  const empty = () => ({ items: [], next: null });
  const crm: CrmDeps = {
    enquiries: {
      list: record('enquiries.list', empty),
      find: record('enquiries.find', () => answers.find),
      create: record('enquiries.create', () => enquiry()),
      update: record('enquiries.update', () => answers.update),
      setStatus: record('enquiries.setStatus', () => answers.status),
      convert: record('enquiries.convert', () => answers.convert),
    },
    projects: {
      list: record('projects.list', empty),
      find: record('projects.find', () => answers.project),
      update: record('projects.update', () => answers.projectChange),
      delivery: record('projects.delivery', () => answers.projectChange),
      setInstalments: record('projects.setInstalments', () => answers.instalments),
      create: record('projects.create', () => answers.booking),
      remove: record('projects.remove', () => answers.projectRemoval),
    },
    events: {
      create: record('events.create', () => answers.event),
      update: record('events.update', () => answers.event),
      remove: record('events.remove', () => answers.removed),
      placeImages: record('events.placeImages', () => answers.place),
    },
    team: {
      list: record('team.list', empty),
      create: record('team.create', () => photographer),
      update: record('team.update', () => answers.photographer),
      events: record('team.events', () => answers.personEvents),
      clashes: record('team.clashes', () => answers.personClashes),
    },
    clients: {
      find: record('clients.find', () => answers.client),
      update: record('clients.update', () => answers.clientChange),
    },
    idempotency: memoryIdempotency(),
  };
  return { crm, calls, answers };
}

let app: FastifyInstance;
let repos: ReturnType<typeof recordingRepos>;

beforeEach(() => {
  repos = recordingRepos();
  app = buildApp({
    env: { NODE_ENV: 'test', WEB_ORIGIN: ['http://localhost:5173'] as [string] },
    checkDatabase: async () => {},
    checkStorage: async () => {},
    accounts: fakeAccounts().accounts,
    crm: repos.crm,
  });
});

afterEach(async () => {
  await app.close();
});

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
function send(
  method: Method,
  url: string,
  payload?: unknown,
  user: string | null = 'alice',
  headers: Record<string, string> = {},
) {
  return app.inject({
    method,
    url,
    headers: { ...(user ? { 'x-test-user': user } : {}), ...headers },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}

const called = (method: string) => repos.calls.filter((call) => call.method === method);
const ALICE = {
  companyId: 'studio-alice',
  userId: 'alice',
  memberId: 'member-alice-studio-owner',
  role: 'OWNER',
};
const DAVE = {
  companyId: 'studio-alice',
  userId: 'dave',
  memberId: 'member-alice-studio-member',
  role: 'MEMBER',
};

describe('who may call the CRM', () => {
  it.each([
    ['GET', '/enquiries'],
    ['POST', '/enquiries'],
    ['GET', `/enquiries/${ID}`],
    ['PATCH', `/enquiries/${ID}`],
    ['POST', `/enquiries/${ID}/status`],
    ['POST', `/enquiries/${ID}/convert`],
    ['GET', '/projects'],
    ['POST', '/projects'],
    ['GET', `/projects/${ID}`],
    ['PATCH', `/projects/${ID}`],
    ['PATCH', `/projects/${ID}/delivery`],
    ['PUT', `/projects/${ID}/instalments`],
    ['POST', `/projects/${ID}/events`],
    ['PATCH', `/events/${ID}`],
    ['DELETE', `/events/${ID}?version=1`],
    ['GET', '/team'],
    ['POST', '/team'],
    ['PATCH', `/team/${ID}`],
    ['GET', `/team/${ID}/clashes`],
    ['GET', `/clients/${ID}`],
    ['PATCH', `/clients/${ID}`],
    ['PATCH', `/images/${ID}`],
    ['POST', '/images/move'],
    ['DELETE', `/projects/${ID}`],
  ] as [Method, string][])('%s %s needs a signed-in studio member', async (method, url) => {
    expect((await send(method, url, {}, null)).statusCode).toBe(401);
    expect((await send(method, url, {}, 'carol')).statusCode).toBe(403);
    expect(repos.calls).toEqual([]);
  });

  it('only the owner adds people to the team or changes them; members can see it', async () => {
    expect((await send('GET', '/team', undefined, 'dave')).statusCode).toBe(200);
    expect(
      (await send('POST', '/team', { name: 'Ravi', professions: ['PHOTOGRAPHER'] }, 'dave'))
        .statusCode,
    ).toBe(403);
    expect(
      (await send('PATCH', `/team/${ID}`, { version: 1, active: false }, 'dave')).statusCode,
    ).toBe(403);
    expect(called('team.create')).toEqual([]);
    expect(called('team.update')).toEqual([]);
  });

  it('only the owner deletes a project', async () => {
    expect((await send('DELETE', `/projects/${ID}`, undefined, 'dave')).statusCode).toBe(403);
    expect(called('projects.remove')).toEqual([]);
    expect((await send('DELETE', `/projects/${ID}`)).statusCode).toBe(204);
  });

  it('a member (not only the owner) can work on enquiries, projects, events and clients', async () => {
    expect((await send('POST', '/enquiries', { name: 'Meera' }, 'dave')).statusCode).toBe(201);
    expect((await send('POST', `/enquiries/${ID}/convert`, {}, 'dave')).statusCode).toBe(201);
    expect(
      (await send('POST', `/projects/${ID}/events`, { name: 'Haldi' }, 'dave')).statusCode,
    ).toBe(201);
    expect(
      (await send('PATCH', `/clients/${ID}`, { version: 1, notes: 'Vegetarian' }, 'dave'))
        .statusCode,
    ).toBe(200);
  });

  it('tells the repo who is asking, so a project move knows whether it is the owner', async () => {
    await send('PATCH', `/projects/${ID}`, { version: 1, status: 'COMPLETED' }, 'dave');
    await send('PATCH', `/projects/${ID}`, { version: 1, status: 'COMPLETED' });
    expect(called('projects.update').map((call) => call.args.slice(3))).toEqual([
      [DAVE, 'member'],
      [ALICE, 'owner'],
    ]);
  });

  it("passes the caller's own studio to every repo call, never one from the request", async () => {
    await send('GET', `/enquiries/${ID}`, undefined, 'bob');
    await send('PATCH', `/projects/${ID}`, { version: 1, notes: 'x' }, 'bob');
    await send('DELETE', `/events/${ID}?version=1`, undefined, 'bob');
    await send('PATCH', `/images/${ID}`, { eventId: null, companyId: 'studio-alice' }, 'bob');
    await send('GET', `/clients/${ID}`, undefined, 'bob');
    expect(repos.calls.map((call) => call.args[0])).toEqual(Array(5).fill('studio-bob'));
  });
});

describe('validation', () => {
  it.each([
    ['no name', {}, 'Check name'],
    ['a blank name', { name: '   ' }, 'Check name'],
    ['a bad email', { name: 'Meera', email: 'not-an-email' }, 'Check email'],
    ['a date that is not a day', { name: 'Meera', eventDate: '14/02/2027' }, 'Check eventDate'],
    ['an impossible day', { name: 'Meera', eventDate: '2027-02-30' }, 'Check eventDate'],
    ['BOOKED by hand', { name: 'Meera', status: 'BOOKED' }, 'Check status'],
    ['NOT_BOOKED at once', { name: 'Meera', status: 'NOT_BOOKED' }, 'Check status'],
    ['an unknown source', { name: 'Meera', source: 'BILLBOARD' }, 'Check source'],
    ['a quote in rupees with paise', { name: 'Meera', quoteAmountPaise: 1.5 }, 'Check quote'],
    ['a negative quote', { name: 'Meera', quoteAmountPaise: -100 }, 'Check quote'],
    ['a very long message', { name: 'Meera', message: 'x'.repeat(5001) }, 'Check message'],
  ])('a new enquiry with %s is refused (400) and not saved', async (_case, body, error) => {
    const response = await send('POST', '/enquiries', body);
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toContain(error);
    expect(called('enquiries.create')).toEqual([]);
  });

  it('cleans what it saves: trimmed, email in lower case, phone in +91 form, empty as none', async () => {
    const response = await send('POST', '/enquiries', {
      name: '  Meera  ',
      email: ' Meera@Example.TEST ',
      phone: '98765 43210',
      eventDate: '2027-02-14',
      quoteAmountPaise: 25_000_000,
      followUpAt: '2027-01-05',
    });
    expect(response.statusCode).toBe(201);
    expect(called('enquiries.create')[0]?.args.slice(1)).toEqual([
      {
        name: 'Meera',
        email: 'meera@example.test',
        phone: '+919876543210',
        eventDate: '2027-02-14',
        quoteAmountPaise: 25_000_000,
        followUpAt: '2027-01-05',
      },
      ALICE,
    ]);
  });

  it.each([
    ['PATCH', `/enquiries/${ID}`],
    ['PATCH', `/projects/${ID}`],
    ['PATCH', `/events/${ID}`],
    ['PATCH', `/team/${ID}`],
    ['PATCH', `/clients/${ID}`],
  ] as [Method, string][])('%s %s with nothing to change is refused', async (method, url) => {
    expect((await send(method, url, { version: 1 })).statusCode).toBe(400);
    expect(repos.calls).toEqual([]);
  });

  it.each([
    ['PATCH', `/enquiries/${ID}`, { name: 'x' }],
    ['POST', `/enquiries/${ID}/status`, { status: 'TALKING' }],
    ['PATCH', `/projects/${ID}`, { name: 'x' }],
    ['PATCH', `/projects/${ID}/delivery`, { deliveryStatus: 'DELIVERED' }],
    ['PUT', `/projects/${ID}/instalments`, { instalments: [] }],
    ['PATCH', `/events/${ID}`, { name: 'x' }],
    ['PATCH', `/team/${ID}`, { active: false }],
    ['PATCH', `/clients/${ID}`, { notes: 'x' }],
  ] as [Method, string, object][])(
    '%s %s without the version it read is refused (400)',
    async (method, url, body) => {
      const response = await send(method, url, body);
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toContain('version');
      expect(repos.calls).toEqual([]);
    },
  );

  it('deleting an event needs the version it read', async () => {
    expect((await send('DELETE', `/events/${ID}`)).statusCode).toBe(400);
    expect((await send('DELETE', `/events/${ID}?version=x`)).statusCode).toBe(400);
    expect(repos.calls).toEqual([]);
  });

  it('a status change is not a PATCH: the state helper does it (POST /status)', async () => {
    const response = await send('PATCH', `/enquiries/${ID}`, { version: 1, status: 'TALKING' });
    expect(response.statusCode).toBe(400);
    expect(called('enquiries.update')).toEqual([]);
  });

  it.each([
    ['BOOKED by hand', { version: 1, status: 'BOOKED' }],
    ['NOT_BOOKED without a reason', { version: 1, status: 'NOT_BOOKED' }],
    ['NOT_BOOKED with a blank reason', { version: 1, status: 'NOT_BOOKED', lostReason: ' ' }],
    ['an old status', { version: 1, status: 'QUOTED' }],
  ])('refuses an enquiry status move with %s (400)', async (_case, body) => {
    expect((await send('POST', `/enquiries/${ID}/status`, body)).statusCode).toBe(400);
    expect(called('enquiries.setStatus')).toEqual([]);
  });

  it.each([
    ['an unknown project status', `/projects/${ID}`, { version: 1, status: 'DONE' }],
    [
      'a wedding date with a time',
      `/projects/${ID}`,
      { version: 1, weddingDate: '2027-02-14T10:00:00Z' },
    ],
    ['an event start time that is not a time', `/events/${ID}`, { version: 1, startTime: '25:00' }],
    [
      'an event that ends before it starts',
      `/events/${ID}`,
      { version: 1, dateFrom: '2027-02-14', dateTo: '2027-02-13' },
    ],
    [
      'an event longer than 14 days',
      `/events/${ID}`,
      { version: 1, dateFrom: '2027-02-01', dateTo: '2027-02-15' },
    ],
    [
      'an event role it does not know',
      `/events/${ID}`,
      { version: 1, photographers: [{ photographerId: ID, role: 'Video' }] },
    ],
    [
      'the same photographer twice',
      `/events/${ID}`,
      { version: 1, photographers: [{ photographerId: ID }, { photographerId: ID }] },
    ],
    ['a photo event id that is not an id', `/images/${ID}`, { eventId: 'haldi' }],
    ['a photo project id that is not an id', `/images/${ID}`, { projectId: 'wedding' }],
    ['a photo with nothing to change', `/images/${ID}`, {}],
    ['a team member who is not true or false', `/team/${ID}`, { version: 1, active: 'no' }],
  ])('refuses %s (400)', async (_case, url, body) => {
    expect((await send('PATCH', url, body)).statusCode).toBe(400);
    expect(repos.calls).toEqual([]);
  });

  it.each([
    ['no project', { imageIds: [ID] }],
    ['no photos', { imageIds: [], projectId: ID }],
    ['more than 500 photos', { imageIds: Array(501).fill(ID), projectId: ID }],
    ['a photo id that is not an id', { imageIds: ['IMG_0001'], projectId: ID }],
  ])('refuses a move with %s (400)', async (_case, body) => {
    expect((await send('POST', '/images/move', body)).statusCode).toBe(400);
    expect(repos.calls).toEqual([]);
  });

  it('refuses a new event with no name', async () => {
    const response = await send('POST', `/projects/${ID}/events`, { dateFrom: '2027-02-13' });
    expect(response.statusCode).toBe(400);
  });

  it('a new event with one day lasts that day', async () => {
    await send('POST', `/projects/${ID}/events`, { name: 'Haldi', dateFrom: '2027-02-13' });
    expect(called('events.create')[0]?.args[2]).toMatchObject({
      dateFrom: '2027-02-13',
      dateTo: '2027-02-13',
    });
  });

  it('a team member needs at least one profession, from the list', async () => {
    expect((await send('POST', '/team', { name: 'Ravi' })).statusCode).toBe(400);
    expect((await send('POST', '/team', { name: 'Ravi', professions: [] })).statusCode).toBe(400);
    expect(
      (await send('POST', '/team', { name: 'Ravi', professions: ['SECOND_SHOOTER'] })).statusCode,
    ).toBe(400);
    await send('POST', '/team', { name: 'Ravi', professions: ['CINEMATOGRAPHER', 'EDITOR'] });
    expect(called('team.create')[0]?.args.slice(1)).toEqual([
      expect.objectContaining({ professions: ['CINEMATOGRAPHER', 'EDITOR'] }),
      ALICE,
    ]);
  });

  it('refuses a list filter or page it does not know', async () => {
    expect((await send('GET', '/enquiries?status=MAYBE')).statusCode).toBe(400);
    expect((await send('GET', '/enquiries?status=LOST')).statusCode).toBe(400);
    expect((await send('GET', '/projects?status=PLANNED')).statusCode).toBe(400);
    expect((await send('GET', '/projects?deliveryStatus=SOON')).statusCode).toBe(400);
    expect((await send('GET', '/team?active=yes')).statusCode).toBe(400);
    expect((await send('GET', '/enquiries?cursor=nonsense')).statusCode).toBe(400);
    expect(repos.calls).toEqual([]);
  });

  it('answers 404 for an id that is not an id, without asking the database', async () => {
    expect((await send('GET', '/enquiries/123')).statusCode).toBe(404);
    expect((await send('GET', '/projects/123')).statusCode).toBe(404);
    expect((await send('DELETE', '/events/123?version=1')).statusCode).toBe(404);
    expect((await send('POST', '/enquiries/123/convert', {})).statusCode).toBe(404);
    expect((await send('GET', '/clients/123')).statusCode).toBe(404);
    expect((await send('GET', '/team/123/clashes')).statusCode).toBe(404);
    expect(repos.calls).toEqual([]);
  });
});

describe('versions', () => {
  it.each([
    ['PATCH', `/enquiries/${ID}`, { version: 1, name: 'x' }, 'update', 'enquiry'],
    ['POST', `/enquiries/${ID}/status`, { version: 1, status: 'TALKING' }, 'status', 'enquiry'],
    ['PATCH', `/projects/${ID}`, { version: 1, name: 'x' }, 'projectChange', 'project'],
    ['PATCH', `/events/${ID}`, { version: 1, name: 'x' }, 'event', 'event'],
    ['PATCH', `/team/${ID}`, { version: 1, active: false }, 'photographer', 'photographer'],
    ['PATCH', `/clients/${ID}`, { version: 1, notes: 'x' }, 'clientChange', 'client'],
  ] as const)(
    'a stale %s %s answers 409 with the row as it is now',
    async (method, url, body, answer, field) => {
      const current = { id: ID, version: 2 };
      (repos.answers as Record<string, unknown>)[answer] = { kind: 'stale', current };
      const response = await send(method, url, body);
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({
        error: 'This changed while you were editing. Reload to see the latest.',
        current: { [field]: current },
      });
    },
  );

  it('a stale event delete answers 409', async () => {
    repos.answers.removed = { kind: 'stale', current: null };
    expect((await send('DELETE', `/events/${ID}?version=1`)).statusCode).toBe(409);
    expect(called('events.remove')[0]?.args).toEqual(['studio-alice', ID, 1]);
  });

  it('passes the version and who is editing to the repo', async () => {
    await send('PATCH', `/enquiries/${ID}`, { version: 3, name: 'Meera' }, 'dave');
    expect(called('enquiries.update')[0]?.args).toEqual([
      'studio-alice',
      ID,
      { version: 3, name: 'Meera' },
      DAVE,
    ]);
  });
});

describe('state moves', () => {
  it('moves an enquiry through POST /status, with the reason when not booked', async () => {
    const response = await send('POST', `/enquiries/${ID}/status`, {
      version: 1,
      status: 'NOT_BOOKED',
      lostReason: ' Went with another studio ',
    });
    expect(response.statusCode).toBe(200);
    expect(called('enquiries.setStatus')[0]?.args).toEqual([
      'studio-alice',
      ID,
      { version: 1, status: 'NOT_BOOKED', lostReason: 'Went with another studio' },
      ALICE,
    ]);
  });

  it('a move the state helper refuses answers its status code and message', async () => {
    repos.answers.status = {
      kind: 'illegal',
      error: new IllegalMove('A booked enquiry stays booked.', 409),
    };
    const booked = await send('POST', `/enquiries/${ID}/status`, { version: 1, status: 'NEW' });
    expect(booked.statusCode).toBe(409);
    expect(booked.json().error).toBe('A booked enquiry stays booked.');
    repos.answers.projectChange = {
      kind: 'illegal',
      error: new IllegalMove('Only the owner completes a project.', 403),
    };
    const done = await send(
      'PATCH',
      `/projects/${ID}`,
      { version: 1, status: 'COMPLETED' },
      'dave',
    );
    expect(done.statusCode).toBe(403);
  });

  it('a delivery move back needs a reason the repo gets', async () => {
    await send('PATCH', `/projects/${ID}/delivery`, {
      version: 1,
      deliveryStatus: 'PHOTOS_IN',
      reason: 'Client asked for more edits',
    });
    expect(called('projects.delivery')[0]?.args.slice(2)).toEqual([
      { version: 1, deliveryStatus: 'PHOTOS_IN', reason: 'Client asked for more edits' },
      ALICE,
      'owner',
    ]);
  });

  it('cancelling an event is a PATCH with status CANCELLED', async () => {
    await send('PATCH', `/events/${ID}`, { version: 1, status: 'CANCELLED' });
    expect(called('events.update')[0]?.args[2]).toMatchObject({ status: 'CANCELLED' });
  });
});

describe('confirm deal (convert)', () => {
  const deal = {
    client: { name: ' Priya ', email: 'PRIYA@Example.com', phone: '' },
    project: { totalPaise: 30_000_000, deliveryDueDate: '2027-04-01' },
    firstEvent: { name: 'Wedding', dateFrom: '2027-02-14', dateTo: '2027-02-15' },
    team: [
      { photographerId: ID, role: 'LEAD' },
      { photographerId: randomUUID(), role: 'SECOND_SHOOTER' },
    ],
    instalments: [
      { number: 1, dueDate: '2027-01-01', amountPaise: 10_000_000 },
      { number: 2, dueDate: '2027-02-01', amountPaise: 10_000_000 },
      { number: 3, dueDate: '2027-03-01', amountPaise: 10_000_000 },
    ],
  };

  it('answers 201 with the enquiry and its project, and passes the deal on cleaned', async () => {
    const response = await send('POST', `/enquiries/${ID}/convert`, deal);
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ enquiry: { status: 'BOOKED' }, project: { id: ID } });
    const [companyId, enquiryId, passed, actor] = called('enquiries.convert')[0]!.args;
    expect([companyId, enquiryId, actor]).toEqual(['studio-alice', ID, ALICE]);
    expect(passed).toMatchObject({
      client: { name: 'Priya', email: 'priya@example.com', phone: null },
      firstEvent: { name: 'Wedding', dateFrom: '2027-02-14', dateTo: '2027-02-15' },
      instalments: deal.instalments,
    });
  });

  it('refuses a team without a first event', async () => {
    const response = await send('POST', `/enquiries/${ID}/convert`, { team: deal.team });
    expect(response.statusCode).toBe(400);
    expect(called('enquiries.convert')).toEqual([]);
  });

  it('a plan that does not add up to the total answers 400 (I2)', async () => {
    repos.answers.convert = {
      kind: 'plan-mismatch',
      totalPaise: 30_000_000,
      planPaise: 20_000_000,
    };
    const response = await send('POST', `/enquiries/${ID}/convert`, deal);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ totalPaise: 30_000_000, planPaise: 20_000_000 });
  });

  it('a double booking answers 409 with the clashes; acknowledgeClash reaches the repo', async () => {
    repos.answers.convert = { kind: 'double-booked', clashes: [clash] };
    const response = await send('POST', `/enquiries/${ID}/convert`, deal);
    expect(response.statusCode).toBe(409);
    expect(response.json().clashes).toEqual([clash]);
    await send('POST', `/enquiries/${ID}/convert`, { ...deal, acknowledgeClash: true });
    expect(called('enquiries.convert')[1]?.args[2]).toMatchObject({ acknowledgeClash: true });
  });

  it('a second conversion answers 409 (I11)', async () => {
    repos.answers.convert = { kind: 'already-converted' };
    const response = await send('POST', `/enquiries/${ID}/convert`, {});
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toContain('already booked');
  });

  it('the same Idempotency-Key and body get the first answer again, without converting twice', async () => {
    const headers = { 'idempotency-key': KEY };
    const first = await send('POST', `/enquiries/${ID}/convert`, deal, 'alice', headers);
    repos.answers.convert = { kind: 'already-converted' };
    const again = await send('POST', `/enquiries/${ID}/convert`, deal, 'alice', headers);
    expect(again.statusCode).toBe(201);
    expect(again.headers['idempotent-replay']).toBe('true');
    expect(again.json()).toEqual(first.json());
    expect(called('enquiries.convert')).toHaveLength(1);
  });

  it('the same key with another body answers 422', async () => {
    const headers = { 'idempotency-key': KEY };
    await send('POST', `/enquiries/${ID}/convert`, deal, 'alice', headers);
    const other = await send(
      'POST',
      `/enquiries/${ID}/convert`,
      { ...deal, project: { totalPaise: 1 } },
      'alice',
      headers,
    );
    expect(other.statusCode).toBe(422);
    expect(called('enquiries.convert')).toHaveLength(1);
  });

  it("one studio's key is not another's", async () => {
    const headers = { 'idempotency-key': KEY };
    await send('POST', `/enquiries/${ID}/convert`, deal, 'alice', headers);
    const bob = await send('POST', `/enquiries/${ID}/convert`, deal, 'bob', headers);
    expect(bob.headers['idempotent-replay']).toBeUndefined();
    expect(called('enquiries.convert')).toHaveLength(2);
  });

  it('refuses a key that is too short to be one', async () => {
    const response = await send('POST', `/enquiries/${ID}/convert`, deal, 'alice', {
      'idempotency-key': 'abc',
    });
    expect(response.statusCode).toBe(400);
    expect(called('enquiries.convert')).toEqual([]);
  });
});

describe('projects, instalments and clients', () => {
  it('passes the list filters to the repo', async () => {
    const cursor = Buffer.from(`${NOW}|${ID}`).toString('base64url');
    await send(
      'GET',
      `/projects?status=CONFIRMED&deliveryStatus=PHOTOS_IN&from=2027-01-01&to=2027-12-31&cursor=${cursor}`,
    );
    expect(called('projects.list')[0]?.args[0]).toMatchObject({
      companyId: 'studio-alice',
      status: 'CONFIRMED',
      deliveryStatus: 'PHOTOS_IN',
      from: '2027-01-01',
      to: '2027-12-31',
      after: { createdAt: new Date(NOW), id: ID },
      limit: 50,
    });
  });

  it('a new project needs a name and exactly one of a client of the studio or a new one', async () => {
    const name = { project: { name: 'Mehta wedding' } };
    expect((await send('POST', '/projects', name)).statusCode).toBe(400);
    expect(
      (
        await send('POST', '/projects', {
          ...name,
          clientId: ID,
          client: { name: 'Mehta' },
        })
      ).statusCode,
    ).toBe(400);
    const made = await send('POST', '/projects', { ...name, clientId: ID });
    expect(made.statusCode).toBe(201);
    repos.answers.booking = { kind: 'missing-client' };
    expect((await send('POST', '/projects', { ...name, clientId: ID })).statusCode).toBe(404);
  });

  it('replaces the instalment plan; a plan that does not add up is refused, a paid one is locked', async () => {
    const plan = {
      version: 1,
      totalPaise: 20_000_000,
      instalments: [
        { number: 1, dueDate: '2027-01-01', amountPaise: 10_000_000 },
        { number: 2, dueDate: '2027-02-01', amountPaise: 10_000_000 },
      ],
    };
    expect((await send('PUT', `/projects/${ID}/instalments`, plan)).statusCode).toBe(200);
    expect(called('projects.setInstalments')[0]?.args.slice(2)).toEqual([plan, ALICE]);
    repos.answers.instalments = { kind: 'plan-mismatch', totalPaise: 20_000_000, planPaise: 1 };
    expect((await send('PUT', `/projects/${ID}/instalments`, plan)).statusCode).toBe(400);
    repos.answers.instalments = { kind: 'plan-locked' };
    expect((await send('PUT', `/projects/${ID}/instalments`, plan)).statusCode).toBe(409);
  });

  it.each([
    ['numbers out of order', [{ number: 2, dueDate: '2027-01-01', amountPaise: 100 }]],
    ['a zero amount', [{ number: 1, dueDate: '2027-01-01', amountPaise: 0 }]],
    ['a float amount', [{ number: 1, dueDate: '2027-01-01', amountPaise: 10.5 }]],
  ])('refuses a plan with %s', async (_case, instalments) => {
    expect(
      (await send('PUT', `/projects/${ID}/instalments`, { version: 1, instalments })).statusCode,
    ).toBe(400);
    expect(repos.calls).toEqual([]);
  });

  it('reads and changes a client; an email of another of their clients answers 409', async () => {
    const read = await send('GET', `/clients/${ID}`);
    expect(read.json()).toEqual({ client });
    const changed = await send('PATCH', `/clients/${ID}`, { version: 1, notes: 'Vegetarian' });
    expect(changed.statusCode).toBe(200);
    expect(called('clients.update')[0]?.args.slice(2)).toEqual([
      { version: 1, notes: 'Vegetarian' },
      ALICE,
    ]);
    repos.answers.clientChange = { kind: 'email-taken' };
    expect(
      (await send('PATCH', `/clients/${ID}`, { version: 1, email: 'x@example.test' })).statusCode,
    ).toBe(409);
  });
});

describe('answers', () => {
  it('lists a page and the cursor of the next one', async () => {
    repos.crm.enquiries.list = async () => ({
      items: [enquiry()],
      next: { createdAt: new Date(NOW), id: ID },
    });
    const first = await send('GET', '/enquiries?status=TALKING');
    expect(first.json()).toMatchObject({ items: [{ id: ID }], nextCursor: expect.any(String) });
    expect((await send('GET', `/enquiries?cursor=${first.json().nextCursor}`)).statusCode).toBe(
      200,
    );
  });

  it('a double booking of an event answers 409 with the clashes', async () => {
    repos.answers.event = { kind: 'double-booked', clashes: [clash] };
    const added = await send('POST', `/projects/${ID}/events`, {
      name: 'Haldi',
      dateFrom: '2027-02-13',
    });
    expect(added.statusCode).toBe(409);
    expect(added.json()).toEqual({
      error:
        'Ravi is already on another event those days. Add anyway, or change the dates or the team.',
      clashes: [clash],
    });
    const changed = await send('PATCH', `/events/${ID}`, { version: 1, dateFrom: '2027-02-13' });
    expect(changed.statusCode).toBe(409);
  });

  it('"Add anyway" sends acknowledgeClash, which the repo gets with who added it', async () => {
    await send('POST', `/projects/${ID}/events`, { name: 'Haldi', acknowledgeClash: true });
    expect(called('events.create')[0]?.args.slice(2)).toEqual([
      expect.objectContaining({ acknowledgeClash: true }),
      ALICE,
    ]);
  });

  it("lists a person's events and clashes for any member, and 404 for someone not on the team", async () => {
    const events = await send('GET', `/team/${ID}/events`, undefined, 'dave');
    expect(events.json()).toEqual({ events: [] });
    const clashes = await send('GET', `/team/${ID}/clashes`, undefined, 'dave');
    expect(clashes.json()).toEqual({ clashes: [] });
    expect(called('team.clashes')[0]?.args.slice(0, 2)).toEqual(['studio-alice', ID]);
    repos.answers.personEvents = null;
    repos.answers.personClashes = null;
    expect((await send('GET', `/team/${ID}/events`)).statusCode).toBe(404);
    expect((await send('GET', `/team/${ID}/clashes`)).statusCode).toBe(404);
  });

  it("another studio's records answer 404 (the repo found none)", async () => {
    repos.answers.find = null;
    repos.answers.update = { kind: 'missing' };
    repos.answers.status = { kind: 'missing' };
    repos.answers.convert = { kind: 'missing' };
    repos.answers.project = null;
    repos.answers.projectChange = { kind: 'missing' };
    repos.answers.instalments = { kind: 'missing' };
    repos.answers.event = { kind: 'missing' };
    repos.answers.removed = { kind: 'missing' };
    repos.answers.place = { kind: 'missing-project' };
    repos.answers.projectRemoval = { kind: 'missing' };
    repos.answers.photographer = { kind: 'missing' };
    repos.answers.client = null;
    repos.answers.clientChange = { kind: 'missing' };
    const answers = await Promise.all([
      send('GET', `/enquiries/${ID}`),
      send('PATCH', `/enquiries/${ID}`, { version: 1, name: 'x' }),
      send('POST', `/enquiries/${ID}/status`, { version: 1, status: 'TALKING' }),
      send('POST', `/enquiries/${ID}/convert`, {}),
      send('GET', `/projects/${ID}`),
      send('PATCH', `/projects/${ID}`, { version: 1, name: 'x' }),
      send('PATCH', `/projects/${ID}/delivery`, { version: 1, deliveryStatus: 'DELIVERED' }),
      send('PUT', `/projects/${ID}/instalments`, { version: 1, instalments: [] }),
      send('POST', `/projects/${ID}/events`, { name: 'x' }),
      send('PATCH', `/events/${ID}`, { version: 1, name: 'x' }),
      send('DELETE', `/events/${ID}?version=1`),
      send('POST', '/images/move', { imageIds: [ID], projectId: ID }),
      send('PATCH', `/team/${ID}`, { version: 1, active: false }),
      send('DELETE', `/projects/${ID}`),
      send('GET', `/clients/${ID}`),
      send('PATCH', `/clients/${ID}`, { version: 1, notes: 'x' }),
    ]);
    expect(answers.map((answer) => answer.statusCode)).toEqual(Array(16).fill(404));
  });

  it('refuses a photographer who is not on the team, and an event of another studio for a photo', async () => {
    repos.answers.event = { kind: 'unknown-photographer' };
    const assign = await send('PATCH', `/events/${ID}`, {
      version: 1,
      photographers: [{ photographerId: randomUUID() }],
    });
    expect(assign.statusCode).toBe(400);
    expect(assign.json().error).toContain('not on your team');
    repos.answers.place = { kind: 'missing-event' };
    expect((await send('PATCH', `/images/${ID}`, { eventId: ID })).statusCode).toBe(400);
    repos.answers.place = { kind: 'event-elsewhere' };
    const elsewhere = await send('PATCH', `/images/${ID}`, { eventId: ID });
    expect(elsewhere.statusCode).toBe(400);
    expect(elsewhere.json().error).toContain('another project');
  });

  it('moves photos in one call and passes the project, event and mover to the repo', async () => {
    repos.answers.place = {
      kind: 'saved',
      images: [
        { id: ID, projectId: ID, eventId: null },
        { id: ID, projectId: ID, eventId: null },
      ],
    };
    const other = randomUUID();
    const response = await send('POST', '/images/move', {
      imageIds: [ID, other, ID],
      projectId: ID,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ moved: 2 });
    expect(called('events.placeImages')[0]?.args).toEqual([
      'studio-alice',
      [ID, other],
      { projectId: ID },
      ALICE,
    ]);
  });

  it('refuses a move with 409 naming the share links that hold the photos', async () => {
    repos.answers.place = { kind: 'shared', links: ['Family', 'Priya & Arjun, wedding'] };
    for (const response of [
      await send('POST', '/images/move', { imageIds: [ID], projectId: ID }),
      await send('PATCH', `/images/${ID}`, { projectId: ID }),
    ]) {
      expect(response.statusCode).toBe(409);
      expect(response.json().links).toEqual(['Family', 'Priya & Arjun, wedding']);
      expect(response.json().error).toContain('"Family" and "Priya & Arjun, wedding"');
    }
  });

  it('refuses to delete a project that still has photos (409, with the count)', async () => {
    repos.answers.projectRemoval = { kind: 'has-photos', photoCount: 12 };
    const response = await send('DELETE', `/projects/${ID}`);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ photoCount: 12 });
    expect(response.json().error).toContain('12 photos');
  });

  it('deleting an event answers 204', async () => {
    expect((await send('DELETE', `/events/${ID}?version=1`)).statusCode).toBe(204);
  });

  it('a PATCH from another site is refused, like any other change', async () => {
    const response = await app.inject({
      method: 'PATCH',
      url: `/projects/${ID}`,
      headers: { 'x-test-user': 'alice', origin: 'https://evil.example' },
      payload: { version: 1, name: 'x' },
    });
    expect(response.statusCode).toBe(403);
    expect(repos.calls).toEqual([]);
  });
});
