// Projects: booked jobs, each for one client, made by converting an enquiry. Read and changed by any
// member of the studio.
import type { Db, Prisma } from '@shotroom/db';
import {
  projectStatusSchema,
  updateProjectRequestSchema,
  type Project,
  type ProjectDetail,
  type ProjectEvent,
  type ProjectListResponse,
  type ProjectResponse,
  type ProjectChange,
  type ProjectStatus,
  type UpdateProjectRequest,
  type DeleteProjectBlocked,
} from '@shotroom/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MemberGuard } from './accounts';
import {
  CRM_PAGE_SIZE,
  NEWEST_FIRST,
  UUID,
  afterCursor,
  fromDay,
  parseBody,
  readCursor,
  sendPage,
  toDay,
  toPage,
  type Page,
} from './crm-common';
import { fail } from './http';
import type { PageCursor } from './images';

export const PROJECT_SELECT = {
  id: true,
  name: true,
  status: true,
  date: true,
  notes: true,
  enquiryId: true,
  isImported: true,
  createdAt: true,
  updatedAt: true,
  client: { select: { id: true, name: true, email: true, phone: true } },
} satisfies Prisma.ProjectSelect;

export const EVENT_SELECT = {
  id: true,
  projectId: true,
  name: true,
  date: true,
  startTime: true,
  days: true,
  location: true,
  notes: true,
  createdAt: true,
  updatedAt: true,
  photographers: {
    select: { role: true, photographer: { select: { id: true, name: true, active: true } } },
    orderBy: { photographer: { name: 'asc' } },
  },
} satisfies Prisma.EventSelect;

/** A project's events, earliest day first; events with no day yet come last. */
const EVENTS = {
  where: { deletedAt: null },
  orderBy: [{ date: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
  select: EVENT_SELECT,
} satisfies Prisma.Project$eventsArgs;

type ProjectRow = Prisma.ProjectGetPayload<{ select: typeof PROJECT_SELECT }>;
type EventRow = Prisma.EventGetPayload<{ select: typeof EVENT_SELECT }>;

export function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    date: toDay(row.date),
    notes: row.notes,
    client: row.client,
    isImported: row.isImported,
    enquiryId: row.enquiryId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toEvent(row: EventRow): ProjectEvent {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    date: toDay(row.date),
    startTime: row.startTime,
    days: row.days,
    location: row.location,
    notes: row.notes,
    photographers: row.photographers.map(({ role, photographer }) => ({ ...photographer, role })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface ProjectRepo {
  list(query: {
    companyId: string;
    status: ProjectStatus | null;
    after: PageCursor | null;
    limit: number;
  }): Promise<Page<Project>>;
  /** With its events and who shoots them. Null when the studio has no such project. */
  find(companyId: string, projectId: string): Promise<ProjectDetail | null>;
  update(
    companyId: string,
    projectId: string,
    change: ProjectChange,
  ): Promise<ProjectDetail | null>;
  /** Soft-deletes a project that holds no photos. Archiving is by status, not by deleting. */
  remove(companyId: string, projectId: string): Promise<ProjectRemoval>;
}

export type ProjectRemoval =
  | { kind: 'deleted' }
  | { kind: 'missing' }
  /** It still holds this many photos that are not deleted. */
  | { kind: 'has-photos'; photoCount: number };

/** One project of one studio, with its events. Also used after converting an enquiry. */
export async function findProject(
  prisma: Db,
  companyId: string,
  projectId: string,
): Promise<ProjectDetail | null> {
  const row = await prisma.project.findFirst({
    where: { id: projectId, companyId, deletedAt: null },
    select: { ...PROJECT_SELECT, events: EVENTS },
  });
  return row ? { ...toProject(row), events: row.events.map(toEvent) } : null;
}

export function createPrismaProjectRepo(prisma: Db): ProjectRepo {
  return {
    async list({ companyId, status, after, limit }) {
      const rows = await prisma.project.findMany({
        where: {
          AND: [{ companyId, deletedAt: null }, status ? { status } : {}, afterCursor(after)],
        },
        orderBy: NEWEST_FIRST,
        take: limit + 1,
        select: PROJECT_SELECT,
      });
      return toPage(rows, limit, toProject);
    },

    find: (companyId, projectId) => findProject(prisma, companyId, projectId),

    async update(companyId, projectId, change) {
      const result = await prisma.project.updateMany({
        where: { id: projectId, companyId, deletedAt: null },
        data: { ...change, date: fromDay(change.date) },
      });
      return result.count === 0 ? null : findProject(prisma, companyId, projectId);
    },

    async remove(companyId, projectId) {
      return prisma.$transaction(async (tx): Promise<ProjectRemoval> => {
        const where = { id: projectId, companyId, deletedAt: null };
        if (!(await tx.project.findFirst({ where, select: { id: true } }))) {
          return { kind: 'missing' };
        }
        const photoCount = await tx.image.count({
          where: { projectId, companyId, deletedAt: null },
        });
        if (photoCount > 0) return { kind: 'has-photos', photoCount };
        await tx.project.updateMany({ where, data: { deletedAt: new Date() } });
        return { kind: 'deleted' };
      });
    },
  };
}

export function registerProjectRoutes(
  app: FastifyInstance,
  repo: ProjectRepo,
  guard: MemberGuard,
  /** For deleting: only the studio owner. */
  ownerGuard: MemberGuard = guard,
) {
  // ?status=PLANNED&cursor=...
  app.get<{ Querystring: { status?: string; cursor?: string } }>(
    '/projects',
    async (request, reply): Promise<ProjectListResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const status = request.query.status
        ? projectStatusSchema.safeParse(request.query.status)
        : null;
      if (status && !status.success) {
        return fail(reply, 400, 'Choose PLANNED, IN_PROGRESS, DELIVERED or CANCELLED.');
      }
      const after = readCursor(request.query.cursor, reply);
      if (after === undefined) return reply;
      return sendPage(
        await repo.list({
          companyId: member.companyId,
          status: status?.data ?? null,
          after,
          limit: CRM_PAGE_SIZE,
        }),
      );
    },
  );

  app.get<{ Params: { id: string } }>(
    '/projects/:id',
    async (request, reply): Promise<ProjectResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const { id } = request.params;
      const project = UUID.test(id) ? await repo.find(member.companyId, id) : null;
      if (!project) return fail(reply, 404, 'Project not found.');
      return { project };
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdateProjectRequest }>(
    '/projects/:id',
    async (request, reply): Promise<ProjectResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const change = parseBody(updateProjectRequestSchema, request.body, reply);
      if (!change) return reply;
      const { id } = request.params;
      const project = UUID.test(id) ? await repo.update(member.companyId, id, change) : null;
      if (!project) return fail(reply, 404, 'Project not found.');
      return { project };
    },
  );

  // Only an empty project can go. To put one away, set its status (DELIVERED or CANCELLED).
  app.delete<{ Params: { id: string } }>('/projects/:id', async (request, reply) => {
    const member = await ownerGuard(request, reply);
    if (!member) return reply;
    const { id } = request.params;
    const result = UUID.test(id)
      ? await repo.remove(member.companyId, id)
      : ({ kind: 'missing' } as const);
    if (result.kind === 'missing') return fail(reply, 404, 'Project not found.');
    if (result.kind === 'has-photos') {
      const photos = result.photoCount === 1 ? '1 photo' : `${result.photoCount} photos`;
      return reply.code(409).send({
        error: `This project still has ${photos}. Move or delete them first, or mark the project delivered or cancelled instead.`,
        photoCount: result.photoCount,
      } satisfies DeleteProjectBlocked);
    }
    return reply.code(204).send();
  });
}
