import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@shotroom/db';
import {
  createStudioRequestSchema,
  type CreateStudioResponse,
  type MeResponse,
  type Studio,
} from '@shotroom/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { fail, sendWebResponse, toHeaders, toWebRequest } from './http';

/** Who is signed in. */
export interface Session {
  userId: string;
  name: string;
  email: string;
}

/** What the API needs from the login system. Better Auth provides it; tests use a pretend one. */
export interface AuthPort {
  /** Handles /auth/* requests: sign up, sign in, sign out. */
  handler: (request: Request) => Promise<Response>;
  /** The signed-in user for these request headers (cookies), or null. */
  getSession: (headers: Headers) => Promise<Session | null>;
}

/** Studios and who belongs to them. */
export interface StudioRepo {
  /** The studio this user works in, or null if they have not created one. */
  findForUser: (userId: string) => Promise<Studio | null>;
  /** Creates a studio with this user as its owner. Returns null if the user already has one. */
  create: (userId: string, name: string) => Promise<Studio | null>;
}

/** "Rao & Sons Photography" becomes "rao-sons-photography". */
export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '') // drop the accent marks that NFKD splits off (é becomes e)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug || 'studio';
}

export function createPrismaStudioRepo(prisma: PrismaClient): StudioRepo {
  return {
    async findForUser(userId) {
      const membership = await prisma.membership.findFirst({
        where: { userId, company: { deletedAt: null } },
        orderBy: { createdAt: 'asc' },
        include: { company: true },
      });
      if (!membership) return null;
      return { id: membership.company.id, name: membership.company.name, role: membership.role };
    },

    async create(userId, name) {
      // A random suffix keeps the slug unique even when two studios share a name.
      const slug = `${slugify(name)}-${randomBytes(3).toString('hex')}`;
      return prisma.$transaction(async (tx) => {
        // Lock the user row so two clicks at the same moment cannot create two studios.
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
        const existing = await tx.membership.findFirst({ where: { userId } });
        if (existing) return null;
        const company = await tx.company.create({ data: { name, slug } });
        await tx.membership.create({
          data: { userId, companyId: company.id, role: 'OWNER' },
        });
        return { id: company.id, name: company.name, role: 'OWNER' as const };
      });
    },
  };
}

export interface AccountDeps {
  auth: AuthPort;
  studios: StudioRepo;
}

/** Answers "which studio is this request for?", or sends 401 (not signed in) or 403 (no studio yet). */
export type StudioGuard = (request: FastifyRequest, reply: FastifyReply) => Promise<string | null>;

/** Like StudioGuard, and also says who is signed in (for records such as "who made this link"). */
export type MemberGuard = (
  request: FastifyRequest,
  reply: FastifyReply,
) => Promise<{ companyId: string; userId: string; role: Studio['role'] } | null>;

export const OWNER_ONLY = 'Only the studio owner can do this.';

/**
 * Lets only the studio's owner through; a member gets 403. For actions that cannot be undone by a
 * member, such as deleting photos or turning a client's link off.
 */
export function ownerOnly(guard: MemberGuard): MemberGuard {
  return async (request, reply) => {
    const member = await guard(request, reply);
    if (!member) return null;
    if (member.role !== 'OWNER') {
      void fail(reply, 403, OWNER_ONLY);
      return null;
    }
    return member;
  };
}

export function createMemberGuard(deps: AccountDeps): MemberGuard {
  return async (request, reply) => {
    const session = await deps.auth.getSession(toHeaders(request));
    if (!session) {
      void fail(reply, 401, 'Sign in to continue.');
      return null;
    }
    const studio = await deps.studios.findForUser(session.userId);
    if (!studio) {
      void fail(reply, 403, 'Create your studio first.');
      return null;
    }
    return { companyId: studio.id, userId: session.userId, role: studio.role };
  };
}

export function createStudioGuard(
  deps: AccountDeps,
  options: { ownerOnly?: boolean } = {},
): StudioGuard {
  const member = options.ownerOnly ? ownerOnly(createMemberGuard(deps)) : createMemberGuard(deps);
  return async (request, reply) => (await member(request, reply))?.companyId ?? null;
}

/** Login routes (handled by Better Auth), plus /me and /studio. */
export function registerAccountRoutes(app: FastifyInstance, deps: AccountDeps) {
  app.route({
    method: ['GET', 'POST'],
    url: '/auth/*',
    handler: async (request, reply) =>
      sendWebResponse(reply, await deps.auth.handler(toWebRequest(request, '/api'))),
  });

  app.get('/me', async (request, reply): Promise<MeResponse | FastifyReply> => {
    const session = await deps.auth.getSession(toHeaders(request));
    if (!session) return fail(reply, 401, 'Sign in to continue.');
    const studio = await deps.studios.findForUser(session.userId);
    return {
      user: { id: session.userId, name: session.name, email: session.email },
      studio,
    };
  });

  app.post('/studio', async (request, reply): Promise<CreateStudioResponse | FastifyReply> => {
    const session = await deps.auth.getSession(toHeaders(request));
    if (!session) return fail(reply, 401, 'Sign in to continue.');
    const body = createStudioRequestSchema.safeParse(request.body);
    if (!body.success) return fail(reply, 400, 'Give your studio a name of 2 to 80 characters.');
    const studio = await deps.studios.create(session.userId, body.data.name);
    if (!studio) return fail(reply, 409, 'You already have a studio.');
    return reply.code(201).send({ studio });
  });
}
