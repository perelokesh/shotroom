import { describe, expect, it } from 'vitest';
import { PrismaClient } from './generated/client';
import { withSoftDelete } from './soft-delete';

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
  return { db: withSoftDelete(new PrismaClient({ adapter })), sql };
}

const ID = '0198f0e0-1234-7abc-8def-000000000001';
const SKIPS_DELETED = /WHERE.*"deletedAt" IS NULL/s;

/** Runs one query. The empty answer makes some of them throw (no row found), which is fine here. */
async function sqlOf(run: (db: ReturnType<typeof recordingClient>['db']) => Promise<unknown>) {
  const { db, sql } = recordingClient();
  await run(db).catch(() => undefined);
  const query = sql.find((text) => /"(Image|Company)"/.test(text));
  if (!query) throw new Error('no query reached the database');
  return query;
}

describe('reads skip deleted rows', () => {
  const where = { id: ID };
  for (const model of ['image', 'company'] as const) {
    // Each model has its own argument types, but these arguments fit both.
    const on = (db: ReturnType<typeof recordingClient>['db']) => db[model] as typeof db.image;
    it.each([
      ['findUnique', (db) => on(db).findUnique({ where })],
      ['findUniqueOrThrow', (db) => on(db).findUniqueOrThrow({ where })],
      ['findFirst', (db) => on(db).findFirst({ where })],
      ['findFirstOrThrow', (db) => on(db).findFirstOrThrow({ where })],
      ['findMany', (db) => on(db).findMany({ where })],
      ['findMany without arguments', (db) => on(db).findMany()],
      ['count', (db) => on(db).count()],
      ['aggregate', (db) => on(db).aggregate({ _count: true })],
      ['groupBy', (db) => on(db).groupBy({ by: ['createdAt'] })],
    ] satisfies [string, Parameters<typeof sqlOf>[0]][])(`${model}.%s`, async (_name, run) => {
      expect(await sqlOf(run)).toMatch(SKIPS_DELETED);
    });
  }

  it('inside a transaction too', async () => {
    expect(await sqlOf((db) => db.$transaction((tx) => tx.image.findMany()))).toMatch(
      SKIPS_DELETED,
    );
  });

  it("keeps the caller's own conditions, including AND and deletedAt", async () => {
    const sql = await sqlOf((db) =>
      db.image.findMany({
        where: { companyId: ID, deletedAt: { not: null }, AND: [{ status: 'FAILED' }] },
      }),
    );
    expect(sql).toMatch(/"companyId" = /);
    expect(sql).toMatch(/"status" = /);
    expect(sql).toMatch(/"deletedAt" IS NOT NULL/);
    expect(sql).toMatch(SKIPS_DELETED);
  });
});

describe('what the filter leaves alone', () => {
  it('$withDeleted reads deleted rows, also inside a transaction', async () => {
    expect(await sqlOf((db) => db.$withDeleted().image.findMany())).not.toMatch(/IS NULL/);
    expect(
      await sqlOf((db) => db.$withDeleted().$transaction((tx) => tx.image.findMany())),
    ).not.toMatch(/IS NULL/);
  });

  it('writes can reach deleted rows, so a photo can be restored', async () => {
    const sql = await sqlOf((db) =>
      db.image.updateMany({ where: { id: ID }, data: { deletedAt: null } }),
    );
    expect(sql).toMatch(/^UPDATE/);
    expect(sql).not.toMatch(/IS NULL/);
  });

  it('a photo reached through another model is NOT filtered: that query must do it itself', async () => {
    const sql = await sqlOf((db) =>
      db.imageVersion.findMany({ where: { image: { status: 'UPLOADED' } } }),
    );
    expect(sql).not.toMatch(/IS NULL/);
  });
});
