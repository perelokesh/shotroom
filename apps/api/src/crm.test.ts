// The CRM routes without a database: what they accept, what they refuse, who may call them, and how
// each answer of the repos reaches the browser. Studio isolation and the convert rules live in the
// SQL, so they are proven against the real database by scripts/verify-crm.ts (pnpm verify:crm).
import { randomUUID } from 'node:crypto';
import type { Enquiry, Photographer, ProjectDetail, ProjectEvent } from '@shotroom/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type CrmDeps } from './app';
import { fakeAccounts } from './test-doubles';

const NOW = '2026-12-15T10:00:00.000Z';
const ID = '0198f0e0-1234-7abc-8def-000000000001';

const enquiry = (fields: Partial<Enquiry> = {}): Enquiry => ({
  id: ID,
  name: 'Priya & Arjun',
  email: null,
  phone: null,
  eventType: null,
  eventDate: null,
  location: null,
  message: null,
  status: 'NEW',
  projectId: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...fields,
});

const project: ProjectDetail = {
  id: ID,
  name: 'Priya & Arjun, Wedding',
  status: 'PLANNED',
  date: null,
  notes: null,
  client: { id: ID, name: 'Priya & Arjun', email: null, phone: null },
  isImported: false,
  enquiryId: ID,
  createdAt: NOW,
  updatedAt: NOW,
  events: [],
};

const event: ProjectEvent = {
  id: ID,
  projectId: ID,
  name: 'Haldi',
  date: '2027-02-13',
  startTime: null,
  days: 1,
  location: null,
  notes: null,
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
  createdAt: NOW,
};

const clash = {
  photographer: { id: ID, name: 'Ravi' },
  event: { id: ID, name: 'Reception', date: '2027-02-13', days: 1 },
  project: { id: ID, name: 'Mehta wedding' },
};

/** Repos that write down every call and answer from `answers`, which a test may change. */
function recordingRepos() {
  const calls: { method: string; args: unknown[] }[] = [];
  const answers = {
    find: enquiry() as Enquiry | null,
    update: { kind: 'updated', enquiry: enquiry() } as Awaited<
      ReturnType<CrmDeps['enquiries']['update']>
    >,
    convert: { kind: 'converted', enquiry: enquiry({ status: 'BOOKED' }), project } as Awaited<
      ReturnType<CrmDeps['enquiries']['convert']>
    >,
    project: project as ProjectDetail | null,
    event: { kind: 'saved', event } as Awaited<ReturnType<CrmDeps['events']['create']>>,
    removed: true,
    place: { kind: 'saved', images: [{ id: ID, projectId: ID, eventId: ID }] } as Awaited<
      ReturnType<CrmDeps['events']['placeImages']>
    >,
    projectRemoval: { kind: 'deleted' } as Awaited<ReturnType<CrmDeps['projects']['remove']>>,
    photographer: photographer as Photographer | null,
    personEvents: [] as Awaited<ReturnType<CrmDeps['team']['events']>>,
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
      convert: record('enquiries.convert', () => answers.convert),
    },
    projects: {
      list: record('projects.list', empty),
      find: record('projects.find', () => answers.project),
      update: record('projects.update', () => answers.project),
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
    },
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

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
function send(method: Method, url: string, payload?: unknown, user: string | null = 'alice') {
  return app.inject({
    method,
    url,
    headers: user ? { 'x-test-user': user } : {},
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}

const called = (method: string) => repos.calls.filter((call) => call.method === method);

describe('who may call the CRM', () => {
  it.each([
    ['GET', '/enquiries'],
    ['POST', '/enquiries'],
    ['GET', `/enquiries/${ID}`],
    ['PATCH', `/enquiries/${ID}`],
    ['POST', `/enquiries/${ID}/convert`],
    ['GET', '/projects'],
    ['GET', `/projects/${ID}`],
    ['PATCH', `/projects/${ID}`],
    ['POST', `/projects/${ID}/events`],
    ['PATCH', `/events/${ID}`],
    ['DELETE', `/events/${ID}`],
    ['GET', '/team'],
    ['POST', '/team'],
    ['PATCH', `/team/${ID}`],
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
    expect((await send('POST', '/team', { name: 'Ravi' }, 'dave')).statusCode).toBe(403);
    expect((await send('PATCH', `/team/${ID}`, { active: false }, 'dave')).statusCode).toBe(403);
    expect(called('team.create')).toEqual([]);
    expect(called('team.update')).toEqual([]);
  });

  it('only the owner deletes a project', async () => {
    expect((await send('DELETE', `/projects/${ID}`, undefined, 'dave')).statusCode).toBe(403);
    expect(called('projects.remove')).toEqual([]);
    expect((await send('DELETE', `/projects/${ID}`)).statusCode).toBe(204);
  });

  it('a member (not only the owner) can work on enquiries, projects and events', async () => {
    expect((await send('POST', '/enquiries', { name: 'Meera' }, 'dave')).statusCode).toBe(201);
    expect((await send('POST', `/enquiries/${ID}/convert`, {}, 'dave')).statusCode).toBe(201);
    expect(
      (await send('POST', `/projects/${ID}/events`, { name: 'Haldi' }, 'dave')).statusCode,
    ).toBe(201);
  });

  it("passes the caller's own studio to every repo call, never one from the request", async () => {
    await send('GET', `/enquiries/${ID}`, undefined, 'bob');
    await send('PATCH', `/projects/${ID}`, { notes: 'x' }, 'bob');
    await send('DELETE', `/events/${ID}`, undefined, 'bob');
    await send('PATCH', `/images/${ID}`, { eventId: null, companyId: 'studio-alice' }, 'bob');
    expect(repos.calls.map((call) => call.args[0])).toEqual([
      'studio-bob',
      'studio-bob',
      'studio-bob',
      'studio-bob',
    ]);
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
    ['an unknown status', { name: 'Meera', status: 'MAYBE' }, 'Check status'],
    ['a very long message', { name: 'Meera', message: 'x'.repeat(5001) }, 'Check message'],
  ])('a new enquiry with %s is refused (400) and not saved', async (_case, body, error) => {
    const response = await send('POST', '/enquiries', body);
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toContain(error);
    expect(called('enquiries.create')).toEqual([]);
  });

  it('cleans what it saves: trimmed, email in lower case, empty strings as none', async () => {
    const response = await send('POST', '/enquiries', {
      name: '  Meera  ',
      email: ' Meera@Example.TEST ',
      phone: '',
      eventDate: '2027-02-14',
    });
    expect(response.statusCode).toBe(201);
    expect(called('enquiries.create')[0]?.args[1]).toEqual({
      name: 'Meera',
      email: 'meera@example.test',
      phone: null,
      eventDate: '2027-02-14',
    });
  });

  it.each([
    ['PATCH', `/enquiries/${ID}`],
    ['PATCH', `/projects/${ID}`],
    ['PATCH', `/events/${ID}`],
    ['PATCH', `/team/${ID}`],
  ] as [Method, string][])('%s %s with nothing to change is refused', async (method, url) => {
    const response = await send(method, url, {});
    expect(response.statusCode).toBe(400);
    expect(repos.calls).toEqual([]);
  });

  it('refuses setting an enquiry to BOOKED by hand: converting does that', async () => {
    const response = await send('PATCH', `/enquiries/${ID}`, { status: 'BOOKED' });
    expect(response.statusCode).toBe(400);
    expect(called('enquiries.update')).toEqual([]);
  });

  it.each([
    ['an unknown project status', `/projects/${ID}`, { status: 'DONE' }],
    ['a project date with a time', `/projects/${ID}`, { date: '2027-02-14T10:00:00Z' }],
    ['an event start time that is not a time', `/events/${ID}`, { startTime: '25:00' }],
    [
      'an event photographer id that is not an id',
      `/events/${ID}`,
      { photographers: [{ photographerId: 'ravi' }] },
    ],
    [
      'the same photographer twice',
      `/events/${ID}`,
      { photographers: [{ photographerId: ID }, { photographerId: ID }] },
    ],
    ['a photo event id that is not an id', `/images/${ID}`, { eventId: 'haldi' }],
    ['a photo project id that is not an id', `/images/${ID}`, { projectId: 'wedding' }],
    ['a photo with nothing to change', `/images/${ID}`, {}],
    ['a team member who is not true or false', `/team/${ID}`, { active: 'no' }],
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
    expect((await send('POST', `/projects/${ID}/events`, { date: '2027-02-13' })).statusCode).toBe(
      400,
    );
  });

  it('refuses a list filter or page it does not know', async () => {
    expect((await send('GET', '/enquiries?status=MAYBE')).statusCode).toBe(400);
    expect((await send('GET', '/projects?status=DONE')).statusCode).toBe(400);
    expect((await send('GET', '/team?active=yes')).statusCode).toBe(400);
    expect((await send('GET', '/enquiries?cursor=nonsense')).statusCode).toBe(400);
    expect(repos.calls).toEqual([]);
  });

  it('answers 404 for an id that is not an id, without asking the database', async () => {
    expect((await send('GET', '/enquiries/123')).statusCode).toBe(404);
    expect((await send('GET', '/projects/123')).statusCode).toBe(404);
    expect((await send('DELETE', '/events/123')).statusCode).toBe(404);
    expect((await send('POST', '/enquiries/123/convert', {})).statusCode).toBe(404);
    expect(repos.calls).toEqual([]);
  });
});

describe('answers', () => {
  it('lists a page and the cursor of the next one', async () => {
    repos.crm.enquiries.list = async () => ({
      items: [enquiry()],
      next: { createdAt: new Date(NOW), id: ID },
    });
    const first = await send('GET', '/enquiries?status=NEW');
    expect(first.json()).toMatchObject({ items: [{ id: ID }], nextCursor: expect.any(String) });
    expect((await send('GET', `/enquiries?cursor=${first.json().nextCursor}`)).statusCode).toBe(
      200,
    );
  });

  it('passes the decoded cursor and the filter to the repo', async () => {
    const cursor = Buffer.from(`${NOW}|${ID}`).toString('base64url');
    await send('GET', `/projects?status=PLANNED&cursor=${cursor}`);
    expect(called('projects.list')[0]?.args[0]).toEqual({
      companyId: 'studio-alice',
      status: 'PLANNED',
      after: { createdAt: new Date(NOW), id: ID },
      limit: 50,
    });
  });

  it('converting answers 201 with the enquiry and its project', async () => {
    const response = await send('POST', `/enquiries/${ID}/convert`, { projectName: 'P & A' });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ enquiry: { status: 'BOOKED' }, project: { id: ID } });
    expect(called('enquiries.convert')[0]?.args).toEqual([
      'studio-alice',
      ID,
      { projectName: 'P & A' },
      'alice',
    ]);
  });

  it('confirming a deal passes the client, the first event and its team on, cleaned', async () => {
    await send('POST', `/enquiries/${ID}/convert`, {
      client: { name: ' Priya ', email: 'PRIYA@Example.com', phone: '' },
      firstEvent: {
        name: 'Haldi',
        date: '2027-02-13',
        photographers: [{ photographerId: ID, role: 'Lead' }],
      },
    });
    expect(called('enquiries.convert')[0]?.args[2]).toEqual({
      client: { name: 'Priya', email: 'priya@example.com', phone: null },
      firstEvent: {
        name: 'Haldi',
        date: '2027-02-13',
        photographers: [{ photographerId: ID, role: 'Lead' }],
      },
    });
  });

  it('a double booking answers 409 with the clashes, for events and for a confirmed deal', async () => {
    repos.answers.event = { kind: 'double-booked', clashes: [clash] };
    const added = await send('POST', `/projects/${ID}/events`, {
      name: 'Haldi',
      date: '2027-02-13',
    });
    expect(added.statusCode).toBe(409);
    expect(added.json()).toEqual({
      error:
        'Ravi is already on another event that day. Add anyway, or change the date or the team.',
      clashes: [clash],
    });
    const changed = await send('PATCH', `/events/${ID}`, { date: '2027-02-13' });
    expect(changed.statusCode).toBe(409);
    repos.answers.convert = { kind: 'double-booked', clashes: [clash] };
    const deal = await send('POST', `/enquiries/${ID}/convert`, {
      firstEvent: { name: 'Haldi', photographers: [{ photographerId: ID }] },
    });
    expect(deal.statusCode).toBe(409);
    expect(deal.json().clashes).toEqual([clash]);
  });

  it('"Add anyway" sends allowDoubleBooking, which the repo gets', async () => {
    await send('POST', `/projects/${ID}/events`, { name: 'Haldi', allowDoubleBooking: true });
    expect(called('events.create')[0]?.args[2]).toMatchObject({ allowDoubleBooking: true });
  });

  it("lists a person's events for any member, and 404 for someone not on the team", async () => {
    const response = await send('GET', `/team/${ID}/events`);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ events: [] });
    expect(called('team.events')[0]?.args.slice(0, 2)).toEqual(['studio-alice', ID]);
    repos.answers.personEvents = null;
    expect((await send('GET', `/team/${ID}/events`)).statusCode).toBe(404);
    expect((await send('GET', '/team/not-an-id/events')).statusCode).toBe(404);
  });

  it('refuses a profession it does not know, and keeps the ones it does', async () => {
    const bad = await send('POST', '/team', { name: 'Ravi', professions: ['DJ'] });
    expect(bad.statusCode).toBe(400);
    await send('POST', '/team', { name: 'Ravi', professions: ['VIDEOGRAPHER', 'DRONE'] });
    expect(called('team.create')[0]?.args[1]).toMatchObject({
      professions: ['VIDEOGRAPHER', 'DRONE'],
    });
  });

  it('names who added an event, for the activity log', async () => {
    await send('POST', `/projects/${ID}/events`, { name: 'Haldi' });
    expect(called('events.create')[0]?.args[3]).toBe('alice');
  });

  it('a second conversion answers 409', async () => {
    repos.answers.convert = { kind: 'already-converted' };
    const response = await send('POST', `/enquiries/${ID}/convert`);
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toContain('already booked');
  });

  it("another studio's enquiry, project, event or photo answers 404 (the repo found none)", async () => {
    repos.answers.find = null;
    repos.answers.update = { kind: 'missing' };
    repos.answers.convert = { kind: 'missing' };
    repos.answers.project = null;
    repos.answers.event = { kind: 'missing' };
    repos.answers.removed = false;
    repos.answers.place = { kind: 'saved', images: [] };
    repos.answers.projectRemoval = { kind: 'missing' };
    repos.answers.photographer = null;
    const answers = await Promise.all([
      send('GET', `/enquiries/${ID}`),
      send('PATCH', `/enquiries/${ID}`, { name: 'x' }),
      send('POST', `/enquiries/${ID}/convert`),
      send('GET', `/projects/${ID}`),
      send('PATCH', `/projects/${ID}`, { name: 'x' }),
      send('POST', `/projects/${ID}/events`, { name: 'x' }),
      send('PATCH', `/events/${ID}`, { name: 'x' }),
      send('DELETE', `/events/${ID}`),
      send('PATCH', `/images/${ID}`, { eventId: null }),
      send('PATCH', `/team/${ID}`, { active: false }),
      send('DELETE', `/projects/${ID}`),
    ]);
    expect(answers.map((answer) => answer.statusCode)).toEqual(Array(11).fill(404));
  });

  it('refuses a photographer who is not on the team, and an event of another studio for a photo', async () => {
    repos.answers.event = { kind: 'unknown-photographer' };
    const assign = await send('PATCH', `/events/${ID}`, {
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

  it('moves photos in one call and passes the project and event to the repo', async () => {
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

  it('refuses a move to a project the studio does not have (404)', async () => {
    repos.answers.place = { kind: 'missing-project' };
    expect((await send('POST', '/images/move', { imageIds: [ID], projectId: ID })).statusCode).toBe(
      404,
    );
  });

  it('refuses to delete a project that still has photos (409, with the count)', async () => {
    repos.answers.projectRemoval = { kind: 'has-photos', photoCount: 12 };
    const response = await send('DELETE', `/projects/${ID}`);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ photoCount: 12 });
    expect(response.json().error).toContain('12 photos');
  });

  it('changing the status of a booked enquiry answers 409', async () => {
    repos.answers.update = { kind: 'booked' };
    expect((await send('PATCH', `/enquiries/${ID}`, { status: 'LOST' })).statusCode).toBe(409);
  });

  it('deleting an event answers 204', async () => {
    expect((await send('DELETE', `/events/${ID}`)).statusCode).toBe(204);
  });

  it('a PATCH from another site is refused, like any other change', async () => {
    const response = await app.inject({
      method: 'PATCH',
      url: `/projects/${ID}`,
      headers: { 'x-test-user': 'alice', origin: 'https://evil.example' },
      payload: { name: 'x' },
    });
    expect(response.statusCode).toBe(403);
    expect(repos.calls).toEqual([]);
  });
});
