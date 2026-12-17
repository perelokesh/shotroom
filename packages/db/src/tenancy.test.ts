import { describe, expect, it } from 'vitest';
import { PrismaClient } from './generated/client';
import { TenantScopeError, hasCompanyScope, withTenancy } from './soft-delete';

type Adapter = NonNullable<ConstructorParameters<typeof PrismaClient>[0]['adapter']>;

/** A real Prisma client on a database that answers every query with no rows, and writes the SQL down. */
function recordingClient() {
  const sql: string[] = [];
  const about = { provider: 'postgres' as const, adapterName: 'recording' };
  const connection = {
    ...about,
    queryRaw: async (query: { sql: string }) => {
      sql.push(query.sql);
      return { columnNames: [], columnTypes: [], rows: [] };
    },
    executeRaw: async (query: { sql: string }) => {
      sql.push(query.sql);
      return 0;
    },
    executeScript: async () => {},
    dispose: async () => {},
  };
  const adapter: Adapter = {
    ...about,
    connect: async () => ({
      ...connection,
      startTransaction: async () => ({
        ...connection,
        options: { usePhantomQuery: false },
        commit: async () => {},
        rollback: async () => {},
      }),
    }),
  };
  return { db: withTenancy(new PrismaClient({ adapter })), sql };
}

const STUDIO = '0198f0e0-1234-7abc-8def-000000000001';
const OTHER = '0198f0e0-1234-7abc-8def-000000000002';
const ID = '0198f0e0-1234-7abc-8def-0000000000aa';

describe('the tenant guard', () => {
  it.each([
    ['findMany', (db: ReturnType<typeof recordingClient>['db']) => db.image.findMany()],
    ['findFirst by id', (db) => db.image.findFirst({ where: { id: ID } })],
    ['findUnique by id', (db) => db.shareLink.findUnique({ where: { id: ID } })],
    ['count', (db) => db.project.count({ where: { name: 'Wedding' } })],
    ['updateMany', (db) => db.image.updateMany({ where: { id: ID }, data: { width: 1 } })],
    [
      'update',
      (db) =>
        db.studioProfile.update({ where: { companyId: undefined as unknown as string }, data: {} }),
    ],
    ['deleteMany', (db) => db.shareLike.deleteMany({ where: { imageId: ID } })],
    ['groupBy', (db) => db.imageTag.groupBy({ by: ['tagId'] })],
    ['a companyId of undefined', (db) => db.image.findMany({ where: { companyId: undefined } })],
    [
      'a companyId only under OR',
      (db) => db.image.findMany({ where: { OR: [{ companyId: STUDIO }, { id: ID }] } }),
    ],
    ['a negated companyId', (db) => db.image.findMany({ where: { companyId: { not: STUDIO } } })],
    ['an empty list of studios', (db) => db.image.findMany({ where: { companyId: { in: [] } } })],
  ] satisfies [string, (db: ReturnType<typeof recordingClient>['db']) => Promise<unknown>][])(
    'refuses %s on a studio model before it reaches the database',
    async (_name, run) => {
      const { db, sql } = recordingClient();
      await expect(run(db)).rejects.toBeInstanceOf(TenantScopeError);
      expect(sql).toEqual([]);
    },
  );

  it('refuses inside a transaction too', async () => {
    const { db } = recordingClient();
    await expect(db.$transaction((tx) => tx.client.findMany())).rejects.toBeInstanceOf(
      TenantScopeError,
    );
  });

  it('names the model and the way out in its message', async () => {
    const { db } = recordingClient();
    await expect(db.event.findMany()).rejects.toThrow(
      /Event\.findMany has no companyId.*\$unscoped/s,
    );
  });

  it.each([
    [
      'companyId at the top',
      (db: ReturnType<typeof recordingClient>['db']) =>
        db.image.findMany({ where: { companyId: STUDIO } }),
    ],
    [
      'companyId under AND',
      (db) => db.image.findMany({ where: { AND: [{ id: ID }, { companyId: STUDIO }] } }),
    ],
    [
      'companyId with equals',
      (db) => db.project.findMany({ where: { companyId: { equals: STUDIO } } }),
    ],
    [
      'a list of studios',
      (db) => db.image.findMany({ where: { companyId: { in: [STUDIO, OTHER] } } }),
    ],
    [
      'a compound key with companyId',
      (db) =>
        db.client.findUnique({
          where: { companyId_email: { companyId: STUDIO, email: 'a@b.test' } },
        }),
    ],
    [
      'the profile by its studio',
      (db) => db.studioProfile.findUnique({ where: { companyId: STUDIO } }),
    ],
    [
      'an update scoped to the studio',
      (db) => db.image.updateMany({ where: { id: ID, companyId: STUDIO }, data: { width: 1 } }),
    ],
  ] satisfies [string, (db: ReturnType<typeof recordingClient>['db']) => Promise<unknown>][])(
    'lets through %s',
    async (_name, run) => {
      const { db, sql } = recordingClient();
      await run(db);
      expect(sql.length).toBeGreaterThan(0);
    },
  );

  it('leaves Company and the login tables alone', async () => {
    const { db, sql } = recordingClient();
    await db.company.findMany({ where: { slug: 'rao' } });
    await db.user.findMany();
    expect(sql).toHaveLength(2);
  });

  it('does not check creates, whose companyId is a required column', async () => {
    const { db, sql } = recordingClient();
    await db.tag.create({ data: { companyId: STUDIO, name: 'best' } }).catch(() => undefined);
    expect(sql.some((text) => text.includes('INSERT INTO'))).toBe(true);
  });

  it('is skipped only by name, with a reason', async () => {
    const { db, sql } = recordingClient();
    await db
      .$unscoped('test: a link found by its own id')
      .shareLink.findMany({ where: { id: ID } });
    expect(sql).toHaveLength(1);
    expect(() => db.$unscoped('  ')).toThrow(/needs a reason/);
  });

  it('keeps guarding when deleted rows are asked for', async () => {
    const { db } = recordingClient();
    await expect(db.$withDeleted().image.findMany()).rejects.toBeInstanceOf(TenantScopeError);
  });

  it('still skips deleted rows when unscoped, unless asked for them too', async () => {
    const { db, sql } = recordingClient();
    await db.$unscoped('test').image.findMany();
    await db.$unscoped('test').$withDeleted().image.findMany();
    expect(sql[0]).toMatch(/"deletedAt" IS NULL/);
    expect(sql[1]).not.toMatch(/"deletedAt" IS NULL/);
  });
});

describe('hasCompanyScope', () => {
  it('reads the shapes Prisma accepts', () => {
    expect(hasCompanyScope({ companyId: STUDIO })).toBe(true);
    expect(hasCompanyScope({ AND: { companyId: STUDIO } })).toBe(true);
    expect(hasCompanyScope({ userId_companyId: { userId: ID, companyId: STUDIO } })).toBe(true);
    expect(hasCompanyScope({ companyId: '' })).toBe(false);
    expect(hasCompanyScope({ company: { id: STUDIO } })).toBe(false);
    expect(hasCompanyScope(undefined)).toBe(false);
  });
});
