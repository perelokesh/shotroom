import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { isAllowedOrigin, type Env } from '@shotroom/config';
import type { Liveness, Readiness } from '@shotroom/shared';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { registerActivityRoutes, type ActivityRepo } from './activity';
import {
  createMemberGuard,
  ownerOnly,
  createStudioGuard,
  registerAccountRoutes,
  type AccountDeps,
} from './accounts';
import {
  registerPublicShareRoutes,
  registerStudioShareRoutes,
  type ShareDeps,
} from './share-routes';
import { registerClientRoutes, type ClientRepo } from './clients';
import { registerEnquiryRoutes, type EnquiryRepo } from './enquiries';
import type { IdempotencyStore } from './idempotency';
import { registerEventRoutes, type EventRepo } from './events';
import { registerHomeRoutes, type HomeRepo } from './home';
import { fail } from './http';
import { registerProjectRoutes, type ProjectRepo } from './projects';
import { registerStudioProfileRoutes, type StudioProfileDeps } from './studio-profile';
import { registerTeamRoutes, type TeamRepo } from './team';
import { registerUploadRoutes, type UploadDeps } from './uploads';

/** The studio's CRM: enquiries, clients, projects, their events, and the team. */
export interface CrmDeps {
  enquiries: EnquiryRepo;
  projects: ProjectRepo;
  events: EventRepo;
  team: TeamRepo;
  /** One client and changing their details. Left out in tests that are not about clients. */
  clients?: ClientRepo;
  /** Keeps the answers of Confirm deal, New project and the instalment plan (Idempotency-Key). */
  idempotency?: IdempotencyStore;
}

export interface AppDeps {
  /** TRUST_PROXY left out means false: only the connection's own address counts. */
  env: Pick<Env, 'NODE_ENV' | 'WEB_ORIGIN'> & Partial<Pick<Env, 'TRUST_PROXY'>>;
  /** Each check resolves when healthy and throws when not. */
  checkDatabase: () => Promise<void>;
  checkStorage: () => Promise<void>;
  /** Login, /me and /studio. Left out in tests that only exercise health checks. */
  accounts?: AccountDeps;
  /** Upload routes. They need `accounts` too, because every upload belongs to a signed-in studio. */
  uploads?: UploadDeps;
  /** Share links (studio routes need `accounts`) and the public client gallery. */
  shares?: ShareDeps;
  /** Enquiries, projects, events and team. They need `accounts` too. */
  crm?: CrmDeps;
  /** The studio's profile and logo. Needs `accounts` too. */
  profile?: StudioProfileDeps;
  /** The activity log. Needs `accounts` too. */
  activity?: ActivityRepo;
  /** The Home page's lists (GET /home). Needs `accounts` too. */
  home?: HomeRepo;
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

/**
 * "/public/shares/AaJI…/photos/1/download" becomes "/public/shares/[token]/photos/1/download", and
 * the same under a studio's path, "/public/g/rao/shares/AaJI…".
 */
export function redactShareTokens(url: string): string {
  return url.replace(/^(\/public(?:\/g\/[^/?#]+)?)\/shares\/[^/?#]+/, '$1/shares/[token]');
}

/**
 * The address of a request as it may appear in a log: without the keys some addresses carry.
 * Besides galleries, these are the links in account emails: "/auth/reset-password/<token>" and
 * "/auth/verify-email?token=<token>". Login addresses lose their whole query, so a parameter that
 * Better Auth adds later cannot leak either.
 */
export function redactUrl(url: string): string {
  if (!url.startsWith('/auth/')) return redactShareTokens(url);
  return url
    .replace(/[?#].*$/s, '?[redacted]')
    .replace(/^\/auth\/reset-password\/[^?]+/, '/auth/reset-password/[token]');
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    // Decides request.ip, which the rate limit counts by.
    trustProxy: deps.env.TRUST_PROXY ?? false,
    logger:
      deps.env.NODE_ENV === 'test'
        ? false
        : {
            level: deps.env.NODE_ENV === 'production' ? 'info' : 'debug',
            // Gallery addresses and the links in account emails are keys. They never go into a log.
            serializers: {
              req: (request: { method: string; url: string }) => ({
                method: request.method,
                url: redactUrl(request.url),
              }),
            },
          },
  });

  // A browser names the page a request comes from. A change (POST, PATCH, DELETE) sent from another site's
  // page is refused, even though the cookie would ride along: a second guard next to SameSite
  // cookies. Requests with no Origin (scripts, curl) are not from a browser page and pass.
  // Better Auth checks its own routes.
  app.addHook('onRequest', async (request, reply) => {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS')
      return;
    if (request.url.startsWith('/auth/')) return;
    const origin = request.headers.origin;
    if (origin !== undefined && !isAllowedOrigin(origin, deps.env.WEB_ORIGIN)) {
      return fail(reply, 403, 'This request came from another site and was refused.');
    }
  });

  // The web app's addresses: the main one, and each studio's under a wildcard entry. Cookies stay
  // with the address that set them (Better Auth sets no Domain), so a login on one address is
  // never sent to another.
  void app.register(cors, {
    origin: (origin, callback) => {
      callback(null, origin !== undefined && isAllowedOrigin(origin, deps.env.WEB_ORIGIN));
    },
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE'],
    credentials: true,
  });

  // Standard protective headers. The API only answers JSON, so nothing may be loaded or framed.
  void app.register(helmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
  });
  // Limits are set per route (the client gallery), not on every request.
  void app.register(rateLimit, { global: false });

  // Anything a route did not expect: the details go to the log, never to the browser, because they can
  // name tables, storage addresses or internal hosts.
  app.setErrorHandler((error: FastifyError, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) {
      request.log.error({ err: error }, 'request failed');
      return reply.code(500).send({ error: 'Something went wrong on our side. Try again.' });
    }
    // 4xx from Fastify itself: a body that is not JSON, or one that is too large.
    const message =
      status === 413 ? 'That request is too large.' : 'That request could not be read.';
    return reply.code(status).send({ error: message });
  });
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'Not found.' }));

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
    // The reason helps on a developer's computer. Elsewhere it would tell strangers about our setup.
    const shown = (check: { ok: boolean; error?: string }) =>
      deps.env.NODE_ENV === 'production' ? { ok: check.ok } : check;
    return {
      status: healthy ? 'ok' : 'degraded',
      checks: { database: shown(database), storage: shown(storage) },
    };
  });

  if (deps.accounts) registerAccountRoutes(app, deps.accounts);
  if (deps.uploads) {
    if (!deps.accounts) throw new Error('Upload routes need login: pass `accounts` as well.');
    registerUploadRoutes(
      app,
      deps.uploads,
      createStudioGuard(deps.accounts),
      createStudioGuard(deps.accounts, { ownerOnly: true }),
      createMemberGuard(deps.accounts),
    );
  }
  if (deps.shares) {
    if (!deps.accounts) throw new Error('Share routes need login: pass `accounts` as well.');
    registerStudioShareRoutes(
      app,
      deps.shares,
      createMemberGuard(deps.accounts),
      ownerOnly(createMemberGuard(deps.accounts)),
    );
    const shares = { ...deps.shares, origins: deps.shares.origins ?? deps.env.WEB_ORIGIN };
    // In its own scope, so the rate limit plugin (registered above) is ready before these routes.
    void app.register(async (scope) => registerPublicShareRoutes(scope, shares));
  }
  if (deps.crm) {
    if (!deps.accounts) throw new Error('CRM routes need login: pass `accounts` as well.');
    const member = createMemberGuard(deps.accounts);
    registerEnquiryRoutes(app, deps.crm.enquiries, member, deps.crm.idempotency);
    registerProjectRoutes(app, deps.crm.projects, member, ownerOnly(member), deps.crm.idempotency);
    if (deps.crm.clients) registerClientRoutes(app, deps.crm.clients, member);
    registerEventRoutes(app, deps.crm.events, member);
    registerTeamRoutes(app, deps.crm.team, member, ownerOnly(member));
  }
  if (deps.profile) {
    if (!deps.accounts) throw new Error('Profile routes need login: pass `accounts` as well.');
    const member = createMemberGuard(deps.accounts);
    registerStudioProfileRoutes(app, deps.profile, member, ownerOnly(member));
  }

  if (deps.activity) {
    if (!deps.accounts) throw new Error('The activity log needs login: pass `accounts` as well.');
    registerActivityRoutes(app, deps.activity, createMemberGuard(deps.accounts));
  }

  if (deps.home) {
    if (!deps.accounts) throw new Error('Home needs login: pass `accounts` as well.');
    registerHomeRoutes(app, deps.home, createMemberGuard(deps.accounts));
  }

  return app;
}
