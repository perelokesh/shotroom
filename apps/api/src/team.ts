// The team: photographers the studio sends to events. They have no login. Any member can see the
// team; only the owner adds people, changes them or takes them off (active: false).
import type { Db, Prisma } from '@shotroom/db';
import {
  createPhotographerRequestSchema,
  eventsOverlap,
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
import {
  CRM_PAGE_SIZE,
  NEWEST_FIRST,
  UUID,
  afterCursor,
  parseBody,
  readCursor,
  sendPage,
  toDay,
  toPage,
  type Page,
} from './crm-common';
import { fail } from './http';
import type { PageCursor } from './images';

const PHOTOGRAPHER_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  professions: true,
  active: true,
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
  create(companyId: string, data: NewPhotographer): Promise<Photographer>;
  /** Null when the studio has no such photographer. */
  update(
    companyId: string,
    photographerId: string,
    change: PhotographerChange,
  ): Promise<Photographer | null>;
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
        where: { AND: [{ companyId }, active === null ? {} : { active }, afterCursor(after)] },
        orderBy: NEWEST_FIRST,
        take: limit + 1,
        select: PHOTOGRAPHER_SELECT,
      });
      return toPage(rows, limit, toPhotographer);
    },

    async create(companyId, data) {
      const row = await prisma.photographer.create({
        data: { ...data, companyId },
        select: PHOTOGRAPHER_SELECT,
      });
      return toPhotographer(row);
    },

    async update(companyId, photographerId, change) {
      const result = await prisma.photographer.updateMany({
        where: { id: photographerId, companyId },
        data: change,
      });
      if (result.count === 0) return null;
      const row = await prisma.photographer.findFirst({
        where: { id: photographerId, companyId },
        select: PHOTOGRAPHER_SELECT,
      });
      return row ? toPhotographer(row) : null;
    },

    async events(companyId, photographerId, today) {
      const person = await prisma.photographer.findFirst({
        where: { id: photographerId, companyId },
        select: { id: true },
      });
      if (!person) return null;
      // Started before today but still running is upcoming too: look back as far as one can run.
      const from = new Date(`${today}T00:00:00.000Z`);
      from.setUTCDate(from.getUTCDate() - 13);
      const rows = await prisma.eventPhotographer.findMany({
        where: {
          companyId,
          photographerId,
          event: {
            deletedAt: null,
            project: { deletedAt: null },
            OR: [{ date: null }, { date: { gte: from } }],
          },
        },
        select: {
          role: true,
          event: {
            select: {
              id: true,
              name: true,
              date: true,
              days: true,
              startTime: true,
              location: true,
              project: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: [{ event: { date: { sort: 'asc', nulls: 'last' } } }, { event: { name: 'asc' } }],
        take: PHOTOGRAPHER_EVENTS_LIMIT,
      });
      const events = rows
        .map(({ role, event }) => ({ ...event, date: toDay(event.date), role }))
        .filter((event) => {
          if (!event.date) return true;
          const last = new Date(`${event.date}T00:00:00.000Z`);
          last.setUTCDate(last.getUTCDate() + event.days - 1);
          return last.toISOString().slice(0, 10) >= today;
        });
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
      const photographer = await repo.create(member.companyId, data);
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
      const today = new Date().toISOString().slice(0, 10);
      const events = UUID.test(id) ? await repo.events(member.companyId, id, today) : null;
      if (!events) return fail(reply, 404, 'Photographer not found.');
      return { events };
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdatePhotographerRequest }>(
    '/team/:id',
    async (request, reply): Promise<PhotographerResponse | FastifyReply> => {
      const member = await ownerGuard(request, reply);
      if (!member) return reply;
      const change = parseBody(updatePhotographerRequestSchema, request.body, reply);
      if (!change) return reply;
      const { id } = request.params;
      const photographer = UUID.test(id) ? await repo.update(member.companyId, id, change) : null;
      if (!photographer) return fail(reply, 404, 'Photographer not found.');
      return { photographer };
    },
  );
}
