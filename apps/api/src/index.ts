import { loadEnv } from '@shotroom/config';
import { createPrismaClient } from '@shotroom/db';
import {
  MAKE_COPY_QUEUE,
  MAKE_COPY_QUEUE_OPTIONS,
  PROCESS_IMAGE_QUEUE,
  PROCESS_IMAGE_QUEUE_OPTIONS,
  PROCESS_LOGO_QUEUE,
  PROCESS_LOGO_QUEUE_OPTIONS,
} from '@shotroom/shared';
import { assertBucketReachable, createStorageClient, createUploadStorage } from '@shotroom/storage';
import { PgBoss } from 'pg-boss';
import { createPrismaActivityRepo } from './activity';
import { createPrismaHomeRepo } from './home';
import { createPrismaStudioRepo } from './accounts';
import { buildApp } from './app';
import { createAuth, toAuthPort } from './auth';
import { createSmtpMailer } from './mail';
import { createPrismaClientRepo } from './clients';
import { createPrismaEnquiryRepo } from './enquiries';
import { createPrismaIdempotencyStore } from './idempotency';
import { createPrismaEventRepo } from './events';
import { createPrismaImageRepo } from './images';
import { createPrismaProjectRepo } from './projects';
import { assertDownloadsCanStart, defaultDownloadPolicy } from './download-policy';
import { createJobQueue } from './jobs';
import { createShareTokens } from './share-tokens';
import { createPrismaShareRepo } from './shares';
import { createPrismaStudioProfileRepo } from './studio-profile';
import { createPrismaTeamRepo } from './team';

const env = loadEnv();
// Before anything connects: production without payments would give every download away.
assertDownloadsCanStart(env);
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

// The API only hands jobs to the worker. It does no queue upkeep of its own (the worker does that).
const boss = new PgBoss({
  connectionString: env.DATABASE_URL,
  supervise: false,
  schedule: false,
});
boss.on('error', (error) => console.error('[api] queue error', error));
await boss.start();
await boss.createQueue(PROCESS_IMAGE_QUEUE, PROCESS_IMAGE_QUEUE_OPTIONS);
await boss.createQueue(MAKE_COPY_QUEUE, MAKE_COPY_QUEUE_OPTIONS);
await boss.createQueue(PROCESS_LOGO_QUEUE, PROCESS_LOGO_QUEUE_OPTIONS);

const uploadStorage = createUploadStorage({
  client: storage,
  signingClient: signingStorage,
  bucket: env.S3_BUCKET,
});
const jobs = createJobQueue(boss);
const profiles = createPrismaStudioProfileRepo(prisma);

const app = buildApp({
  env,
  checkDatabase: async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
  checkStorage: () => assertBucketReachable(storage, env.S3_BUCKET),
  accounts: {
    auth: toAuthPort(
      createAuth({
        prisma,
        secret: env.BETTER_AUTH_SECRET,
        webOrigins: env.WEB_ORIGIN,
        mailer: createSmtpMailer(env.SMTP_URL, env.MAIL_FROM),
        log: (message, error) => app.log.error({ err: error }, message),
      }),
    ),
    studios: createPrismaStudioRepo(prisma),
    signLogo: (key) => uploadStorage.signDownload(key),
  },
  uploads: {
    repo: createPrismaImageRepo(prisma),
    storage: uploadStorage,
    jobs,
    storageLimitBytes: env.STUDIO_STORAGE_LIMIT_GB * 1e9,
  },
  shares: {
    repo: createPrismaShareRepo(prisma),
    tokens: createShareTokens(env.SHARE_TOKEN_SECRET),
    storage: uploadStorage,
    jobs,
    downloadPolicy: defaultDownloadPolicy(env),
    origins: env.WEB_ORIGIN,
    profiles,
  },
  profile: { repo: profiles, storage: uploadStorage, jobs },
  crm: {
    enquiries: createPrismaEnquiryRepo(prisma),
    projects: createPrismaProjectRepo(prisma),
    events: createPrismaEventRepo(prisma),
    team: createPrismaTeamRepo(prisma),
    clients: createPrismaClientRepo(prisma),
    idempotency: createPrismaIdempotencyStore(prisma),
  },
  activity: createPrismaActivityRepo(prisma),
  home: createPrismaHomeRepo(prisma),
});

async function shutdown(signal: string) {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await boss.stop({ graceful: true, timeout: 10_000 });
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
