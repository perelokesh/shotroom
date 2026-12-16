// The team: photographers the studio sends to events. They have no login. Any member can see the
// team; only the owner adds people, changes them or takes them off (active: false).
import type { Db, Prisma } from '@shotroom/db';
import {
  createPhotographerRequestSchema,
  updatePhotographerRequestSchema,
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
  active: true,
  createdAt: true,
} satisfies Prisma.PhotographerSelect;

type PhotographerRow = Prisma.PhotographerGetPayload<{ select: typeof PHOTOGRAPHER_SELECT }>;

function toPhotographer(row: PhotographerRow): Photographer {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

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
