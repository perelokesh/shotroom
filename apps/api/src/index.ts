import { loadEnv } from '@shotroom/config';
import { createPrismaClient } from '@shotroom/db';
import { assertBucketReachable, createStorageClient } from '@shotroom/storage';
import { buildApp } from './app';

const env = loadEnv();
const prisma = createPrismaClient(env.DATABASE_URL);
const storage = createStorageClient({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  accessKeyId: env.S3_ACCESS_KEY_ID,
  secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
});

const app = buildApp({
  env,
  checkDatabase: async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
  checkStorage: () => assertBucketReachable(storage, env.S3_BUCKET),
});

async function shutdown(signal: string) {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await prisma.$disconnect();
  storage.destroy();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ host: env.API_HOST, port: env.API_PORT });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
