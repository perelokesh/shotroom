// Home without a database: the day logic (tomorrow, the next two weeks, events that are over), and
// what GET /home accepts, refuses and passes on. The SQL itself (counts, studio isolation, a new
// studio's empty lists) is proven against the real database by scripts/verify-home.ts.
import type { HomeResponse } from '@shotroom/shared';
import { SETUP_STEPS, homeResponseSchema, istToday } from '@shotroom/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { addDays, homeDay, isOver, splitEvents, type DatedEvent, type HomeRepo } from './home';
import { fakeAccounts } from './test-doubles';

const env = { NODE_ENV: 'test' as const, WEB_ORIGIN: ['http://localhost:5173'] as [string] };
const ok = async () => {};
const PROJECT = { id: '0198f0e0-1234-7abc-8def-000000000001', name: 'Priya & Arjun' };

let serial = 0;
const event = (dateFrom: string, days = 1, name = `Event ${++serial}`): DatedEvent => ({
  id: `0198f0e0-1234-7abc-8def-${String(++serial).padStart(12, '0')}`,
  name,
  dateFrom,
  dateTo: addDays(dateFrom, days - 1),
  startTime: null,
  venue: null,
  project: PROJECT,
  photographers: [],
});

describe('the days Home works with', () => {
  it('moves a day forward and back across months', () => {
    expect(addDays('2027-01-31', 1)).toBe('2027-02-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('defaults to the day in India, and takes an asked day only within one day of it', () => {
    const now = new Date('2027-02-14T10:00:00.000Z');
    expect(homeDay(undefined, now)).toBe('2027-02-14');
    expect(homeDay('2027-02-15', now)).toBe('2027-02-15');
    expect(homeDay('2027-02-13', now)).toBe('2027-02-13');
    expect(homeDay('2027-02-16', now)).toBeUndefined();
    expect(homeDay('2026-02-14', now)).toBeUndefined();
  });

  it('turns the day over at midnight in India, not in London (IST boundary)', () => {
    // 18:29 UTC is 23:59 IST: still the 14th. 18:30 UTC is midnight IST: the 15th.
    expect(homeDay(undefined, new Date('2027-02-14T18:29:59.000Z'))).toBe('2027-02-14');
    expect(homeDay(undefined, new Date('2027-02-14T18:30:00.000Z'))).toBe('2027-02-15');
    // So at 23:30 UTC on the 14th, tomorrow is the 16th in India.
    const today = homeDay(undefined, new Date('2027-02-14T23:30:00.000Z'))!;
    const { tomorrow } = splitEvents(
      [event('2027-02-15', 1, 'A'), event('2027-02-16', 1, 'B')],
      today,
    );
    expect(tomorrow.map((item) => item.name)).toEqual(['B']);
  });

  it('puts an event under tomorrow when any of its days is tomorrow, and the rest under coming up', () => {
    const today = '2027-02-14';
    const sangeet = event('2027-02-13', 3, 'Sangeet'); // 13–15: runs into tomorrow
    const wedding = event('2027-02-15', 1, 'Wedding');
    const todayOnly = event('2027-02-14', 1, 'Haldi');
    const reception = event('2027-02-28', 1, 'Reception'); // the 14th day ahead
    const later = event('2027-03-01', 1, 'Later'); // past the two weeks
    const past = event('2027-02-10', 2, 'Past');
    const { tomorrow, upcoming } = splitEvents(
      [later, reception, wedding, past, todayOnly, sangeet],
      today,
    );
    expect(tomorrow.map((item) => item.name)).toEqual(['Sangeet', 'Wedding']);
    expect(upcoming.map((item) => item.name)).toEqual(['Haldi', 'Reception']);
  });

  it('calls an event over only after its last day', () => {
    expect(isOver({ dateTo: '2027-02-13' }, '2027-02-14')).toBe(true);
    expect(isOver({ dateTo: '2027-02-14' }, '2027-02-14')).toBe(false);
    expect(isOver({ dateTo: '2027-02-15' }, '2027-02-14')).toBe(false);
  });
});

const empty = (today: string): HomeResponse => ({
  today,
  tomorrow: { count: 0, items: [] },
  payments: { available: false, count: 0, items: [] },
  upcoming: { count: 0, items: [] },
  waiting: { count: 0, items: [] },
  setup: {
    done: false,
    steps: SETUP_STEPS.map((step) => ({ step, done: false })),
  },
  activity: { count: 0, items: [] },
});

let app: ReturnType<typeof buildApp> | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** A Home per studio, kept in memory, that writes down how it was asked. */
function setup(homes: Record<string, (today: string) => HomeResponse> = {}) {
  const asked: { companyId: string; today: string }[] = [];
  const repo: HomeRepo = {
    home: async (companyId, today) => {
      asked.push({ companyId, today });
      return (homes[companyId] ?? empty)(today);
    },
  };
  app = buildApp({
    env,
    checkDatabase: ok,
    checkStorage: ok,
    accounts: fakeAccounts().accounts,
    home: repo,
  });
  return { asked };
}

const get = (url: string, user: string | null = 'alice') =>
  app!.inject({ method: 'GET', url, headers: user ? { 'x-test-user': user } : {} });

describe('GET /home', () => {
  it('needs a login (401) and a studio (403)', async () => {
    setup();
    expect((await get('/home', null)).statusCode).toBe(401);
    expect((await get('/home', 'carol')).statusCode).toBe(403);
  });

  it('answers every section in one response, in the shared shape', async () => {
    setup({
      'studio-alice': (today) => ({
        ...empty(today),
        tomorrow: { count: 1, items: [{ ...event(addDays(today, 1)), clashes: [] }] },
        waiting: {
          count: 1,
          items: [
            {
              kind: 'enquiry-follow-up',
              enquiry: {
                id: '0198f0e0-1234-7abc-8def-0000000000aa',
                name: 'Rohan Iyer',
                status: 'NEW',
                followUpAt: today,
                updatedAt: '2027-02-10T10:00:00.000Z',
              },
            },
          ],
        },
      }),
    });
    const response = await get('/home');
    expect(response.statusCode).toBe(200);
    const body = homeResponseSchema.parse(response.json());
    expect(Object.keys(body).sort()).toEqual(
      ['activity', 'payments', 'setup', 'today', 'tomorrow', 'upcoming', 'waiting'].sort(),
    );
    expect(body.tomorrow.count).toBe(1);
    expect(body.payments).toEqual({ available: false, count: 0, items: [] });
    expect(body.setup.steps.map((item) => item.step)).toEqual([...SETUP_STEPS]);
  });

  it('shows each studio its own Home only, whatever the request says', async () => {
    const { asked } = setup();
    await get('/home?companyId=studio-bob');
    await get('/home', 'bob');
    await get('/home', 'dave'); // a member who is not the owner
    expect(asked.map((query) => query.companyId)).toEqual([
      'studio-alice',
      'studio-bob',
      'studio-alice',
    ]);
  });

  it('uses the day in India, or an asked day near it, and refuses any other (400)', async () => {
    const { asked } = setup();
    const server = istToday();
    expect((await get(`/home?today=${addDays(server, 1)}`)).statusCode).toBe(200);
    expect(asked[0]!.today).toBe(addDays(server, 1));
    expect((await get('/home')).statusCode).toBe(200);
    expect(asked[1]!.today).toBe(server);
    expect((await get(`/home?today=${addDays(server, 5)}`)).statusCode).toBe(400);
    expect((await get('/home?today=tomorrow')).statusCode).toBe(400);
    expect(asked).toHaveLength(2);
  });
});
