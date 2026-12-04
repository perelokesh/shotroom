import cors from '@fastify/cors';
import type { Env } from '@shotroom/config';
import type { Liveness, Readiness } from '@shotroom/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { createStudioGuard, registerAccountRoutes, type AccountDeps } from './accounts';
import { registerUploadRoutes, type UploadDeps } from './uploads';

export interface AppDeps {
  env: Pick<Env, 'NODE_ENV' | 'WEB_ORIGIN'>;
  /** Each check resolves when healthy and throws when not. */
  checkDatabase: () => Promise<void>;
  checkStorage: () => Promise<void>;
  /** Login, /me and /studio. Left out in tests that only exercise health checks. */
  accounts?: AccountDeps;
  /** Upload routes. They need `accounts` too, because every upload belongs to a signed-in studio. */
  uploads?: UploadDeps;
}

const CHECK_TIMEOUT_MS = 2000;

async function runCheck(check: () => Promise<void>): Promise<{ ok: boolean; error?: string }> {
  try {
    await Promise.race([
      check(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timed out')), CHECK_TIMEOUT_MS).unref(),
      ),
    ]);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'unknown error' };
  }
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    logger:
      deps.env.NODE_ENV === 'test'
        ? false
        : { level: deps.env.NODE_ENV === 'production' ? 'info' : 'debug' },
  });

  void app.register(cors, {
    origin: deps.env.WEB_ORIGIN,
    methods: ['GET', 'HEAD', 'POST', 'DELETE'],
    credentials: true,
  });

  // Liveness: the process is up. Used by Docker and hosting health checks.
  app.get('/health', async (): Promise<Liveness> => ({ status: 'ok' }));

  // Readiness: the process can reach what it needs.
  app.get('/health/ready', async (_request, reply): Promise<Readiness> => {
    const [database, storage] = await Promise.all([
      runCheck(deps.checkDatabase),
      runCheck(deps.checkStorage),
    ]);
    const healthy = database.ok && storage.ok;
    if (!healthy) void reply.code(503);
    return { status: healthy ? 'ok' : 'degraded', checks: { database, storage } };
  });

  if (deps.accounts) registerAccountRoutes(app, deps.accounts);
  if (deps.uploads) {
    if (!deps.accounts) throw new Error('Upload routes need login: pass `accounts` as well.');
    registerUploadRoutes(app, deps.uploads, createStudioGuard(deps.accounts));
  }

  return app;
}
