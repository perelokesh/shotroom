import { loadEnv } from '@shotroom/config';
import { createPrismaClient } from '@shotroom/db';
import { assertBucketReachable, createStorageClient, createUploadStorage } from '@shotroom/storage';
import { createPrismaStudioRepo } from './accounts';
import { buildApp } from './app';
import { createAuth, toAuthPort } from './auth';
import { createPrismaImageRepo } from './images';

const env = loadEnv();
const prisma = createPrismaClient(env.DATABASE_URL);
const storageSettings = {
  region: env.S3_REGION,
  accessKeyId: env.S3_ACCESS_KEY_ID,
  secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
};
const storage = createStorageClient({ ...storageSettings, endpoint: env.S3_ENDPOINT });
// Signed upload addresses are opened by the browser, so they must use the public address.
const signingStorage = createStorageClient({
  ...storageSettings,
  endpoint: env.S3_PUBLIC_ENDPOINT,
});

const app = buildApp({
  env,
  checkDatabase: async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
  checkStorage: () => assertBucketReachable(storage, env.S3_BUCKET),
  accounts: {
    auth: toAuthPort(
      createAuth({ prisma, secret: env.BETTER_AUTH_SECRET, webOrigin: env.WEB_ORIGIN }),
    ),
    studios: createPrismaStudioRepo(prisma),
  },
  uploads: {
    repo: createPrismaImageRepo(prisma),
    storage: createUploadStorage({
      client: storage,
      signingClient: signingStorage,
      bucket: env.S3_BUCKET,
    }),
  },
});

async function shutdown(signal: string) {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await prisma.$disconnect();
  storage.destroy();
  signingStorage.destroy();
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
