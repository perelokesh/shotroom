// The team: photographers the studio sends to events. They have no login. Any member can see the
// team; only the owner adds people, changes them or takes them off (active: false). Every edit sends
// the version it read.
import type { Db, Prisma } from '@shotroom/db';
import {
  createPhotographerRequestSchema,
  eventsOverlap,
  istToday,
  type PhotographerClashesResponse,
  photographerProfessionSchema,
  updatePhotographerRequestSchema,
  type PhotographerEvent,
  type PhotographerEventsResponse,
  type PhotographerProfession,
  type CreatePhotographerRequest,
  type NewPhotographer,
  type Photographer,
  type PhotographerChange,
  type PhotographerResponse,
  type TeamListResponse,
  type UpdatePhotographerRequest,
} from '@shotroom/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MemberGuard } from './accounts';
import { recordActivity } from './activity';
import {
  CRM_PAGE_SIZE,
  NEWEST_FIRST,
  UUID,
  afterCursor,
  changedBy,
  fromDay,
  madeBy,
  parseBody,
  readCursor,
  sendPage,
  toDay,
  toPage,
  type Actor,
  type Page,
} from './crm-common';
import { fail } from './http';
import type { PageCursor } from './images';
import { sendChange, type VersionedChange } from './projects';

const PHOTOGRAPHER_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  professions: true,
  active: true,
  version: true,
  createdAt: true,
} satisfies Prisma.PhotographerSelect;

type PhotographerRow = Prisma.PhotographerGetPayload<{ select: typeof PHOTOGRAPHER_SELECT }>;

function toPhotographer(row: PhotographerRow): Photographer {
  return {
    ...row,
    // The column is plain text: a value this version does not know is left out, not shown.
    professions: row.professions.filter(
      (value): value is PhotographerProfession =>
        photographerProfessionSchema.safeParse(value).success,
    ),
    createdAt: row.createdAt.toISOString(),
  };
}

/** The most events GET /team/:id/events lists. */
export const PHOTOGRAPHER_EVENTS_LIMIT = 100;

export interface TeamRepo {
  list(query: {
    companyId: string;
    /** Null: everyone, on the team or not. */
    active: boolean | null;
    after: PageCursor | null;
    limit: number;
  }): Promise<Page<Photographer>>;
  create(companyId: string, data: NewPhotographer, actor: Actor): Promise<Photographer>;
  update(
    companyId: string,
    photographerId: string,
    change: PhotographerChange,
    actor: Actor,
  ): Promise<VersionedChange<Photographer>>;
  /**
   * Each pair of their scheduled events from `today` on that share a day. Null when the studio has
   * no such photographer.
   */
  clashes(
    companyId: string,
    photographerId: string,
    today: string,
  ): Promise<PhotographerClashesResponse['clashes'] | null>;
  /**
   * Their live events from `today` on (soonest first), then the ones with no date, each with the
   * others of theirs it shares a day with. Null when the studio has no such photographer.
   */
  events(
    companyId: string,
    photographerId: string,
    today: string,
  ): Promise<PhotographerEvent[] | null>;
}

export function createPrismaTeamRepo(prisma: Db): TeamRepo {
  return {
    async list({ companyId, active, after, limit }) {
      const rows = await prisma.photographer.findMany({
        where: {
          AND: [
            { companyId, deletedAt: null },
            active === null ? {} : { active },
            afterCursor(after),
          ],
        },
        orderBy: NEWEST_FIRST,
        take: limit + 1,
        select: PHOTOGRAPHER_SELECT,
      });
      return toPage(rows, limit, toPhotographer);
    },

    async create(companyId, data, actor) {
      return prisma.$transaction(async (tx) => {
        const row = await tx.photographer.create({
          data: { ...data, companyId, ...madeBy(actor.memberId) },
          select: PHOTOGRAPHER_SELECT,
        });
        await recordActivity(tx, {
          kind: 'team.changed',
          companyId,
          actor: { userId: actor.userId },
          payload: { photographerId: row.id, name: row.name, change: 'added' },
        });
        return toPhotographer(row);
      });
    },

    async update(companyId, photographerId, { version, ...change }, actor) {
      const where = { id: photographerId, companyId, deletedAt: null };
      const read = () => prisma.photographer.findFirst({ where, select: PHOTOGRAPHER_SELECT });
      const outcome = await prisma.$transaction(async (tx) => {
        const before = await tx.photographer.findFirst({ where, select: { active: true } });
        if (!before) return 'missing' as const;
        const result = await tx.photographer.updateMany({
          where: { ...where, version },
          data: { ...change, version: { increment: 1 }, ...changedBy(actor.memberId) },
        });
        if (result.count === 0) return 'stale' as const;
        const row = await tx.photographer.findFirstOrThrow({ where, select: PHOTOGRAPHER_SELECT });
        const kind =
          change.active === false && before.active
            ? 'deactivated'
            : change.active === true && !before.active
              ? 'reactivated'
              : 'updated';
        await recordActivity(tx, {
          kind: 'team.changed',
          companyId,
          actor: { userId: actor.userId },
          payload: { photographerId, name: row.name, change: kind },
        });
        return 'saved' as const;
      });
      const row = await read();
      if (!row) return { kind: 'missing' };
      return outcome === 'saved'
        ? { kind: 'saved', row: toPhotographer(row) }
        : { kind: 'stale', current: toPhotographer(row) };
    },

    async clashes(companyId, photographerId, today) {
      const events = await this.events(companyId, photographerId, today);
      if (!events) return null;
      const dated = events.filter((event) => event.dateFrom && event.dateTo);
      const pairs: PhotographerClashesResponse['clashes'] = [];
      for (const [index, event] of dated.entries()) {
        for (const other of dated.slice(index + 1)) {
          if (!eventsOverlap(event, other)) continue;
          const range = (item: typeof event) => ({
            id: item.id,
            name: item.name,
            dateFrom: item.dateFrom!,
            dateTo: item.dateTo!,
            project: item.project,
          });
          pairs.push({ event: range(event), with: range(other) });
        }
      }
      return pairs;
    },

    async events(companyId, photographerId, today) {
      const person = await prisma.photographer.findFirst({
        where: { id: photographerId, companyId, deletedAt: null },
        select: { id: true },
      });
      if (!person) return null;
      // Started before today but still running is upcoming too: its last day counts.
      const rows = await prisma.eventPhotographer.findMany({
        where: {
          companyId,
          photographerId,
          event: {
            deletedAt: null,
            status: 'SCHEDULED',
            project: { deletedAt: null },
            OR: [{ dateFrom: null }, { dateTo: { gte: fromDay(today)! } }],
          },
        },
        select: {
          role: true,
          event: {
            select: {
              id: true,
              name: true,
              dateFrom: true,
              dateTo: true,
              startTime: true,
              venue: true,
              project: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: [
          { event: { dateFrom: { sort: 'asc', nulls: 'last' } } },
          { event: { name: 'asc' } },
        ],
        take: PHOTOGRAPHER_EVENTS_LIMIT,
      });
      const events = rows.map(({ role, event }) => ({
        ...event,
        dateFrom: toDay(event.dateFrom),
        dateTo: toDay(event.dateTo),
        role,
      }));
      return events.map((event) => ({
        ...event,
        clashesWith: events
          .filter((other) => other.id !== event.id && eventsOverlap(event, other))
          .map((other) => ({ id: other.id, name: other.name, projectName: other.project.name })),
      }));
    },
  };
}

export function registerTeamRoutes(
  app: FastifyInstance,
  repo: TeamRepo,
  guard: MemberGuard,
  ownerGuard: MemberGuard,
) {
  // ?active=true|false&cursor=...
  app.get<{ Querystring: { active?: string; cursor?: string } }>(
    '/team',
    async (request, reply): Promise<TeamListResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const { active } = request.query;
      if (active !== undefined && active !== 'true' && active !== 'false') {
        return fail(reply, 400, 'Choose active=true or active=false.');
      }
      const after = readCursor(request.query.cursor, reply);
      if (after === undefined) return reply;
      return sendPage(
        await repo.list({
          companyId: member.companyId,
          active: active === undefined ? null : active === 'true',
          after,
          limit: CRM_PAGE_SIZE,
        }),
      );
    },
  );

  app.post<{ Body: CreatePhotographerRequest }>(
    '/team',
    async (request, reply): Promise<PhotographerResponse | FastifyReply> => {
      const member = await ownerGuard(request, reply);
      if (!member) return reply;
      const data = parseBody(createPhotographerRequestSchema, request.body, reply);
      if (!data) return reply;
      const photographer = await repo.create(member.companyId, data, member);
      return reply.code(201).send({ photographer });
    },
  );

  // Any member: who is shooting what, and where someone is on two events at once.
  app.get<{ Params: { id: string } }>(
    '/team/:id/events',
    async (request, reply): Promise<PhotographerEventsResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const { id } = request.params;
      const events = UUID.test(id) ? await repo.events(member.companyId, id, istToday()) : null;
      if (!events) return fail(reply, 404, 'Photographer not found.');
      return { events };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/team/:id/clashes',
    async (request, reply): Promise<PhotographerClashesResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const { id } = request.params;
      const clashes = UUID.test(id) ? await repo.clashes(member.companyId, id, istToday()) : null;
      if (!clashes) return fail(reply, 404, 'Photographer not found.');
      return { clashes };
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdatePhotographerRequest }>(
    '/team/:id',
    async (request, reply) => {
      const member = await ownerGuard(request, reply);
      if (!member) return reply;
      const change = parseBody(updatePhotographerRequestSchema, request.body, reply);
      if (!change) return reply;
      const { id } = request.params;
      const result = UUID.test(id)
        ? await repo.update(member.companyId, id, change, member)
        : ({ kind: 'missing' } as const);
      return sendChange(reply, result, 'Photographer not found.', (photographer) => ({
        photographer,
      }));
    },
  );
}
