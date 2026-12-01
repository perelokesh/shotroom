import { loadEnv } from '@shotroom/config';
import { PgBoss } from 'pg-boss';

const env = loadEnv();
const boss = new PgBoss(env.DATABASE_URL);

boss.on('error', (error) => console.error('[worker] queue error', error));

const HEARTBEAT = 'system.heartbeat';

await boss.start();
await boss.createQueue(HEARTBEAT);

// Proves the round trip: web/API enqueue, worker processes. Real jobs (previews, copies) replace this.
await boss.work(HEARTBEAT, async ([job]) => {
  console.log('[worker] heartbeat processed', job?.id);
});
await boss.send(HEARTBEAT, { sentAt: new Date().toISOString() });

console.log('[worker] ready, waiting for jobs');

async function shutdown(signal: string) {
  console.log(`[worker] ${signal} received, stopping`);
  await boss.stop({ graceful: true });
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
