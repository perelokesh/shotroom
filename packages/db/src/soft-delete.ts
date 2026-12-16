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
 * Makes every read of companies, images, enquiries, projects and events skip deleted rows, also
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
export function withSoftDelete(prisma: PrismaClient) {
  return prisma.$extends({
    name: 'soft-delete',
    query: { company: reads, image: reads, enquiry: reads, project: reads, event: reads },
    client: {
      /**
       * The same client and connections, without the filter. For the few places that need deleted
       * rows: the purge in the worker, and Recently deleted in the API.
       */
      $withDeleted: () => prisma,
    },
  });
}
