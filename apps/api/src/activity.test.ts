// The activity log without a database: what recordActivity asks Prisma to write, and what GET
// /activity accepts, refuses and passes on. That a line is saved with its change or not at all, its
// order, and studio isolation in SQL are proven against the real database by
// scripts/verify-activity.ts (pnpm verify:activity).
import type { ActivityItem } from '@shotroom/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { recordActivity, uploadBatchKey, type ActivityRepo } from './activity';
import { buildApp } from './app';
import { fakeAccounts } from './test-doubles';

const env = { NODE_ENV: 'test' as const, WEB_ORIGIN: ['http://localhost:5173'] as [string] };
const ok = async () => {};
const PROJECT = '0198f0e0-1234-7abc-8def-000000000001';
const EVENT = '0198f0e0-1234-7abc-8def-000000000002';

/** A transaction that writes down what it was asked to do. */
function recordingTx() {
  const writes: { method: 'create' | 'upsert'; args: unknown }[] = [];
  const tx = {
    activityEvent: {
      create: async (args: unknown) => {
        writes.push({ method: 'create', args });
        return { id: 'a1' };
      },
      upsert: async (args: unknown) => {
        writes.push({ method: 'upsert', args });
        return { id: 'a1' };
      },
    },
  };
  return { tx: tx as unknown as Parameters<typeof recordActivity>[0], writes };
}

describe('recordActivity', () => {
  it('writes one line with its studio, project, event, person and details', async () => {
    const { tx, writes } = recordingTx();
    await recordActivity(tx, {
      kind: 'event.added',
      companyId: 'studio-alice',
      projectId: PROJECT,
      eventId: EVENT,
      actor: { userId: 'alice' },
      payload: { name: 'Haldi' },
    });
    expect(writes).toEqual([
      {
        method: 'create',
        args: {
          data: {
            kind: 'event.added',
            companyId: 'studio-alice',
            projectId: PROJECT,
            eventId: EVENT,
            actorUserId: 'alice',
            payload: { name: 'Haldi' },
          },
          select: { id: true },
        },
      },
    ]);
  });

  it('counts up one line per batch and project, keyed inside the studio', async () => {
    const { tx, writes } = recordingTx();
    const groupKey = uploadBatchKey('batch-1', PROJECT);
    await recordActivity(tx, {
      kind: 'photos.uploaded',
      companyId: 'studio-alice',
      projectId: PROJECT,
      actor: null,
      payload: {},
      groupKey,
    });
    expect(writes).toEqual([
      {
        method: 'upsert',
        args: {
          where: { companyId_groupKey: { companyId: 'studio-alice', groupKey } },
          create: {
            kind: 'photos.uploaded',
            companyId: 'studio-alice',
            projectId: PROJECT,
            eventId: null,
            actorUserId: null,
            payload: {},
            groupKey,
          },
          update: { count: { increment: 1 } },
          select: { id: true },
        },
      },
    ]);
    expect(uploadBatchKey('batch-1', 'other-project')).not.toBe(groupKey);
  });

  it('refuses details that do not fit the kind, before writing anything', async () => {
    const { tx, writes } = recordingTx();
    await expect(
      recordActivity(tx, {
        kind: 'share.created',
        companyId: 'studio-alice',
        actor: null,
        payload: { name: 'Wedding' } as never,
      }),
    ).rejects.toThrow();
    expect(writes).toEqual([]);
  });
});

const item = (id: string): ActivityItem => ({
  id,
  kind: 'photos.uploaded',
  createdAt: '2026-12-17T10:00:00.000Z',
  count: 3,
  actor: { id: 'alice', name: 'Alice' },
  project: { id: PROJECT, name: 'Priya & Arjun', deleted: false },
  event: null,
  payload: {},
});

let app: ReturnType<typeof buildApp> | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

/** A log per studio, kept in memory, that writes down how it was asked. */
function setup(lines: Record<string, ActivityItem[]> = {}) {
  const asked: Parameters<ActivityRepo['list']>[0][] = [];
  const repo: ActivityRepo = {
    list: async (query) => {
      asked.push(query);
      const items = lines[query.companyId] ?? [];
      return {
        items: items.slice(0, query.limit),
        next:
          items.length > query.limit
            ? { createdAt: new Date('2026-12-17T10:00:00.000Z'), id: items[query.limit - 1]!.id }
            : null,
      };
    },
  };
  app = buildApp({
    env,
    checkDatabase: ok,
    checkStorage: ok,
    accounts: fakeAccounts().accounts,
    activity: repo,
  });
  return { asked };
}

const get = (url: string, user: string | null = 'alice') =>
  app!.inject({ method: 'GET', url, headers: user ? { 'x-test-user': user } : {} });

describe('GET /activity', () => {
  it('needs a login (401) and a studio (403)', async () => {
    setup();
    expect((await get('/activity', null)).statusCode).toBe(401);
    expect((await get('/activity', 'carol')).statusCode).toBe(403);
  });

  it('shows each studio its own log only, whatever the request says', async () => {
    const { asked } = setup({ 'studio-alice': [item('a1')], 'studio-bob': [item('b1')] });
    const alice = await get('/activity?companyId=studio-bob');
    expect(alice.json().items.map((line: ActivityItem) => line.id)).toEqual(['a1']);
    const bob = await get('/activity', 'bob');
    expect(bob.json().items.map((line: ActivityItem) => line.id)).toEqual(['b1']);
    // A member who is not the owner sees the studio's log too.
    expect((await get('/activity', 'dave')).json().items).toHaveLength(1);
    expect(asked.map((query) => query.companyId)).toEqual([
      'studio-alice',
      'studio-bob',
      'studio-alice',
    ]);
  });

  it('passes the project and kind filters on', async () => {
    const { asked } = setup();
    await get(`/activity?projectId=${PROJECT}&kind=deal.confirmed`);
    expect(asked[0]).toMatchObject({ projectId: PROJECT, kind: 'deal.confirmed', after: null });
    await get('/activity');
    expect(asked[1]).toMatchObject({ projectId: null, kind: null });
  });

  it('refuses a kind, project or page it does not know (400)', async () => {
    setup();
    const kind = await get('/activity?kind=photos.deleted');
    expect(kind.statusCode).toBe(400);
    expect(kind.json().error).toContain('deal.confirmed');
    expect((await get('/activity?projectId=not-an-id')).statusCode).toBe(400);
    expect((await get('/activity?cursor=garbage')).statusCode).toBe(400);
  });

  it('pages: a cursor while more lines follow, and that cursor reads back', async () => {
    const many = Array.from({ length: 51 }, (_, index) => item(`line-${index}`));
    const { asked } = setup({ 'studio-alice': many });
    const first = (await get('/activity')).json() as { items: unknown[]; nextCursor: string };
    expect(first.items).toHaveLength(50);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = await get(`/activity?cursor=${encodeURIComponent(first.nextCursor)}`);
    expect(second.statusCode).toBe(200);
    expect(asked[1]?.after).toEqual({
      createdAt: new Date('2026-12-17T10:00:00.000Z'),
      id: 'line-49',
    });
  });
});
