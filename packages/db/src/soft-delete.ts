import type { PrismaClient } from './generated/client';

/** The parts of a read's arguments this file looks at. */
interface ReadArgs {
  where?: { AND?: object | object[] } & Record<string, unknown>;
}

/** The same read, and only of rows that are not deleted. Conditions already there keep applying. */
function notDeleted<T>(args: T): T {
  const where = (args as ReadArgs).where;
  const all = [where?.AND ?? []].flat();
  // Under AND, so that a caller's own `deletedAt` condition cannot replace this one.
  return { ...args, where: { ...where, AND: [...all, { deletedAt: null }] } };
}

const read = <T, R>({ args, query }: { args: T; query: (args: T) => R }): R =>
  query(notDeleted(args));

const reads = {
  findUnique: read,
  findUniqueOrThrow: read,
  findFirst: read,
  findFirstOrThrow: read,
  findMany: read,
  count: read,
  aggregate: read,
  groupBy: read,
};

/**
 * Makes every read of companies, images, enquiries, projects, events, clients and the team skip
 * deleted rows, also
 * inside transactions.
 *
 * What it does NOT cover, because Prisma only shows an extension the outermost query:
 * - a row of those models reached through another model (`include`, `select`, or a relation in `where`).
 *   Those queries must still say `deletedAt: null` themselves;
 * - writes (`updateMany`, `delete`...), which must be able to restore and remove deleted rows;
 * - raw SQL.
 *
 * To read deleted rows, ask for them by name: `prisma.$withDeleted().image.findMany(...)`.
 */
const softDeleteQuery = {
  company: reads,
  image: reads,
  enquiry: reads,
  project: reads,
  event: reads,
  client: reads,
  photographer: reads,
};

export function withSoftDelete(prisma: PrismaClient) {
  return prisma.$extends({
    name: 'soft-delete',
    query: softDeleteQuery,
    client: {
      /**
       * The same client and connections, without the filter. For the few places that need deleted
       * rows: the purge in the worker, and Recently deleted in the API.
       */
      $withDeleted: () => prisma,
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Tenant guard
// ---------------------------------------------------------------------------------------------

/**
 * Every model that belongs to one studio: it has a companyId. Company itself is the studio, and the
 * login tables (User, Session, Account, Verification) belong to people, not studios.
 */
export const TENANT_MODELS: ReadonlySet<string> = new Set([
  'Image',
  'ImageVersion',
  'ShareLink',
  'ShareLinkImage',
  'ShareLike',
  'Membership',
  'Tag',
  'ImageTag',
  'Client',
  'ClientVisitor',
  'DownloadEvent',
  'Enquiry',
  'Project',
  'Event',
  'Photographer',
  'EventPhotographer',
  'StudioProfile',
  'ActivityEvent',
  'Instalment',
  'IdempotencyKey',
]);

/** Operations that pick rows with `where`. Creates name their companyId in `data`, which is required. */
const SCOPED_OPERATIONS: ReadonlySet<string> = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'delete',
  'deleteMany',
  'upsert',
]);

/** Thrown before a query on a studio's rows that does not say which studio. A bug, never a user error. */
export class TenantScopeError extends Error {
  constructor(model: string, operation: string) {
    super(
      `${model}.${operation} has no companyId in its where clause. Scope it to the studio, or use ` +
        '$unscoped() where reaching every studio is the point (see packages/db/src/soft-delete.ts).',
    );
    this.name = 'TenantScopeError';
  }
}

/** One studio, or a list of them: a string, { equals: string } or { in: string[] }. */
function isCompanyValue(value: unknown): boolean {
  if (typeof value === 'string') return value.length > 0;
  if (!value || typeof value !== 'object') return false;
  const { equals, in: list } = value as { equals?: unknown; in?: unknown };
  if (typeof equals === 'string') return equals.length > 0;
  return Array.isArray(list) && list.length > 0 && list.every((id) => typeof id === 'string');
}

/**
 * Whether a where clause limits rows to named studios: `companyId` at the top, inside AND, or in a
 * compound unique key such as `companyId_email`. OR and NOT do not count: one branch could be
 * unscoped.
 */
export function hasCompanyScope(where: unknown): boolean {
  if (!where || typeof where !== 'object') return false;
  const clause = where as Record<string, unknown>;
  if ('companyId' in clause && isCompanyValue(clause.companyId)) return true;
  for (const [key, value] of Object.entries(clause)) {
    if (key === 'AND') {
      if ([value].flat().some(hasCompanyScope)) return true;
    } else if (
      key.includes('companyId') &&
      key.includes('_') &&
      value &&
      typeof value === 'object'
    ) {
      if (isCompanyValue((value as Record<string, unknown>).companyId)) return true;
    }
  }
  return false;
}

/** Refuses a query on a studio's rows unless its where clause names the studio. */
function tenantGuard(prisma: PrismaClient) {
  return prisma.$extends({
    name: 'tenant-guard',
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          if (TENANT_MODELS.has(model) && SCOPED_OPERATIONS.has(operation)) {
            const where = (args as { where?: unknown } | undefined)?.where;
            if (!hasCompanyScope(where)) throw new TenantScopeError(model, operation);
          }
          return query(args);
        },
      },
    },
  });
}

type Scoped = ReturnType<typeof withSoftDelete>;

/** The client the apps use. See withTenancy. */
export type TenantDb = Omit<Scoped, '$withDeleted'> & {
  /** The same client, with deleted rows. Still refuses queries that do not name the studio. */
  $withDeleted(): TenantDb;
  /**
   * The same client, without the tenant guard. Only for queries that must reach every studio, or that
   * find the studio from something else first. Say why, so a reader of the call can judge it:
   * - resolving tenancy: a login's memberships, a gallery link by its token's id;
   * - sweeps over all studios in the worker (unfinished uploads, waiting photos, the purge).
   * A worker job never needs it: the job carries its companyId and loads with it.
   */
  $unscoped(reason: string): TenantDb;
};

/**
 * Wraps a client so that:
 * - reads skip deleted companies, photos, enquiries, projects and events (withSoftDelete);
 * - every query on a studio's rows (TENANT_MODELS) must name the studio in its where clause, or it
 *   throws TenantScopeError before reaching the database. Creates are not checked: companyId is a
 *   required column. Rows reached through a relation (`include`, `select`, a relation filter) are
 *   not checked either, because Prisma only shows an extension the outermost query; they are reached
 *   from a row that was itself scoped.
 *
 * The guard is the second line: routes already take the studio from the login, never the request.
 * It catches the query that forgot.
 */
export function withTenancy(prisma: PrismaClient): TenantDb {
  const variants = new Map<string, TenantDb>();
  const build = (guard: boolean, softDelete: boolean): TenantDb => {
    const key = `${guard}:${softDelete}`;
    const known = variants.get(key);
    if (known) return known;
    let client = prisma;
    if (guard) client = tenantGuard(client) as unknown as PrismaClient;
    if (softDelete) {
      client = client.$extends({
        name: 'soft-delete',
        query: softDeleteQuery,
      }) as unknown as PrismaClient;
    }
    const made = client.$extends({
      name: 'tenancy',
      client: {
        $withDeleted: () => build(guard, false),
        $unscoped: (reason: string) => {
          if (reason.trim() === '') throw new Error('$unscoped needs a reason.');
          return build(false, softDelete);
        },
      },
    }) as unknown as TenantDb;
    variants.set(key, made);
    return made;
  };
  return build(true, true);
}
