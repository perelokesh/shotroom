// Ends one share link now, as if its end date had passed. For tests only:
//   pnpm --filter @shotroom/api exec tsx --env-file=../../.env scripts/end-share-link.ts <link id>
// The end-to-end test uses it, because no studio can choose an end date in the past.
import { loadEnv } from '@shotroom/config';
import { createPrismaClient } from '@shotroom/db';

const env = loadEnv();
if (env.NODE_ENV === 'production') {
  console.error('end-share-link is for tests and refuses to run with NODE_ENV=production.');
  process.exit(1);
}
const id = process.argv[2];
if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
  console.error('Give the id of the link to end.');
  process.exit(2);
}

const prisma = createPrismaClient(env.DATABASE_URL).$unscoped(
  'verify script: inspects rows of the studios it made, from outside the API',
);
try {
  // The database's own clock, the one the API judges links by. The column holds UTC without a zone.
  const changed = await prisma.$executeRaw`
    UPDATE "ShareLink" SET "expiresAt" = (now() AT TIME ZONE 'UTC') - interval '1 minute' WHERE id = ${id}`;
  if (changed !== 1) {
    console.error(`No link with id ${id}.`);
    process.exitCode = 1;
  }
} finally {
  await prisma.$disconnect();
}
