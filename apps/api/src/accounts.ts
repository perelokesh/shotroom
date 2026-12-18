import { randomBytes } from 'node:crypto';
import type { Db } from '@shotroom/db';
import {
  SLUG_MAX_LENGTH,
  SLUG_MIN_LENGTH,
  createStudioRequestSchema,
  isReservedSlug,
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

/** A studio as the database has it: the logo is a storage key, signed only when a page needs it. */
export type StudioRecord = Omit<Studio, 'logoUrl'> & {
  logoKey: string | null;
  /** The signed-in person's Membership id: who did it, on the rows they write (createdById). */
  memberId: string;
};

/** Studios and who belongs to them. */
export interface StudioRepo {
  /** The studio this user works in, or null if they have not created one. */
  findForUser: (userId: string) => Promise<StudioRecord | null>;
  /**
   * Creates a studio, its profile, and this user as its owner. `slug` is the address the person asked
   * for (already checked against the reserved list), or null to make one from the name.
   */
  create: (
    userId: string,
    name: string,
    slug: string | null,
  ) => Promise<StudioRecord | 'has-studio' | 'slug-taken'>;
}

/**
 * The addresses to try for a studio that did not ask for one: its name, then its name with a random
 * suffix (always free in practice). Reserved and too-short names go straight to the suffix.
 */
export function slugCandidates(name: string): string[] {
  const base = slugify(name);
  const suffixed = `${base.slice(0, SLUG_MAX_LENGTH - 7).replace(/-+$/g, '')}-${randomBytes(3).toString('hex')}`;
  const plain = base.length >= SLUG_MIN_LENGTH && !isReservedSlug(base) ? [base] : [];
  return [...plain, suffixed];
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

export function createPrismaStudioRepo(prisma: Db): StudioRepo {
  // Finding a login's studio is how tenancy starts, so it cannot be scoped to a studio yet.
  const tenancy = prisma.$unscoped('resolving tenancy: the studio of a signed-in user');
  return {
    async findForUser(userId) {
      const membership = await tenancy.membership.findFirst({
        where: { userId, company: { deletedAt: null } },
        orderBy: { createdAt: 'asc' },
        include: { company: { include: { profile: true } } },
      });
      if (!membership) return null;
      const { company } = membership;
      return {
        id: company.id,
        name: company.name,
        role: membership.role,
        memberId: membership.id,
        slug: company.slug,
        displayName: company.profile?.displayName ?? company.name,
        logoKey: company.profile?.logoKey ?? null,
        // The owner's accent, or else the one suggested from the logo.
        accentColor: company.profile?.accentColor ?? company.profile?.suggestedAccent ?? null,
      };
    },

    async create(userId, name, requested) {
      return tenancy.$transaction(async (tx) => {
        // Lock the user row so two clicks at the same moment cannot create two studios.
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
        const existing = await tx.membership.findFirst({ where: { userId } });
        if (existing) return 'has-studio' as const;
        let slug: string | null = null;
        for (const candidate of requested ? [requested] : slugCandidates(name)) {
          // Deleted studios keep their address: a restored studio's links must still work.
          const taken = await tx.$queryRaw<{ id: string }[]>`
            SELECT "id" FROM "Company" WHERE "slug" = ${candidate}`;
          if (taken.length === 0) {
            slug = candidate;
            break;
          }
        }
        if (!slug) return 'slug-taken' as const;
        const company = await tx.company.create({ data: { name, slug } });
        const owner = await tx.user.findUnique({ where: { id: userId }, select: { email: true } });
        await tx.studioProfile.create({
          data: { companyId: company.id, displayName: name, contactEmail: owner?.email ?? null },
        });
        const membership = await tx.membership.create({
          data: { userId, companyId: company.id, role: 'OWNER' },
          select: { id: true },
        });
        return {
          memberId: membership.id,
          id: company.id,
          name: company.name,
          role: 'OWNER' as const,
          slug,
          displayName: name,
          logoKey: null,
          accentColor: null,
        };
      });
    },
  };
}

export interface AccountDeps {
  auth: AuthPort;
  studios: StudioRepo;
  /** Signs a logo's storage key for the browser. Left out (tests): no logo address. */
  signLogo?: (key: string) => Promise<string>;
}

/** The studio as the browser gets it: the logo key becomes a signed address. */
export async function toStudio(record: StudioRecord, deps: AccountDeps): Promise<Studio> {
  const { logoKey, memberId: _, ...studio } = record;
  return {
    ...studio,
    logoUrl: logoKey && deps.signLogo ? await deps.signLogo(logoKey) : null,
  };
}

/** Answers "which studio is this request for?", or sends 401 (not signed in) or 403 (no studio yet). */
export type StudioGuard = (request: FastifyRequest, reply: FastifyReply) => Promise<string | null>;

/** Like StudioGuard, and also says who is signed in (for records such as "who made this link"). */
export type MemberGuard = (
  request: FastifyRequest,
  reply: FastifyReply,
) => Promise<{
  companyId: string;
  userId: string;
  /** Their Membership id, for actor fields (createdById, updatedById). */
  memberId: string;
  role: Studio['role'];
} | null>;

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
    return {
      companyId: studio.id,
      userId: session.userId,
      memberId: studio.memberId,
      role: studio.role,
    };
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
      studio: studio ? await toStudio(studio, deps) : null,
    };
  });

  app.post('/studio', async (request, reply): Promise<CreateStudioResponse | FastifyReply> => {
    const session = await deps.auth.getSession(toHeaders(request));
    if (!session) return fail(reply, 401, 'Sign in to continue.');
    const body = createStudioRequestSchema.safeParse(request.body);
    if (!body.success) {
      return fail(
        reply,
        400,
        'Give your studio a name of 2 to 80 characters, and an address of 3 to 40 lower-case letters, digits and hyphens.',
      );
    }
    const { name, slug } = body.data;
    if (slug && isReservedSlug(slug)) {
      return fail(reply, 400, `The address "${slug}" is reserved. Choose another.`);
    }
    const created = await deps.studios.create(session.userId, name, slug ?? null);
    if (created === 'has-studio') return fail(reply, 409, 'You already have a studio.');
    if (created === 'slug-taken') {
      return fail(reply, 409, `The address "${slug}" is taken. Choose another.`);
    }
    return reply.code(201).send({ studio: await toStudio(created, deps) });
  });
}
