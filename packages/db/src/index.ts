import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client';
import { withTenancy, type TenantDb } from './soft-delete';

export { PrismaClient };
export type { Company, ImageVersionKind, Prisma } from './generated/client';

export { TenantScopeError, hasCompanyScope, TENANT_MODELS } from './soft-delete';

/**
 * The client the apps use. Reads skip deleted rows, and every query on a studio's rows must name the
 * studio (companyId) in its where clause; see soft-delete.ts for what that covers, how to read deleted
 * rows ($withDeleted) and when to go without the guard ($unscoped). `PrismaClient` itself is the
 * client without either.
 */
export type Db = TenantDb;

/** Prisma 7 needs a driver adapter; this wires the node-postgres one. */
export function createPrismaClient(databaseUrl: string): Db {
  const adapter = new PrismaPg({ connectionString: databaseUrl });
  return withTenancy(new PrismaClient({ adapter }));
}
