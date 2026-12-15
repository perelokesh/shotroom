import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client';
import { withSoftDelete } from './soft-delete';

export { PrismaClient };
export type { Company, ImageVersionKind, Prisma } from './generated/client';

/**
 * The client the apps use. Reads of companies and images skip deleted rows; see soft-delete.ts for
 * what that covers and how to read deleted rows. `PrismaClient` itself is the client without the filter.
 */
export type Db = ReturnType<typeof withSoftDelete>;

/** Prisma 7 needs a driver adapter; this wires the node-postgres one. */
export function createPrismaClient(databaseUrl: string): Db {
  const adapter = new PrismaPg({ connectionString: databaseUrl });
  return withSoftDelete(new PrismaClient({ adapter }));
}
