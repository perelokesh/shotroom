import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';

// Prisma 7 does not read .env by itself, so load the repo-root file here.
try {
  process.loadEnvFile(fileURLToPath(new URL('../../.env', import.meta.url)));
} catch {
  // No .env file: rely on variables already in the environment (CI, production).
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    // `prisma generate` runs on install, before a .env file exists, and never connects.
    // The placeholder lets it run; migrate and studio fail with a connection error if the real value is missing.
    url: process.env.DATABASE_URL ?? 'postgresql://missing-DATABASE_URL@localhost:5433/missing',
  },
});
