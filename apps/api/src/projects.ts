// Projects: booked jobs, each for one client, made by converting an enquiry or from Clients. Read
// and changed by any member of the studio; completing and deleting are for the owner. Status and
// delivery change only through the state helpers (./state); every edit sends the version it read.
import type { Db, Prisma } from '@shotroom/db';
import {
  createProjectRequestSchema,
  deliveryRequestSchema,
  istToday,
  planTotal,
  projectListQuerySchema,
  putInstalmentsRequestSchema,
  updateProjectRequestSchema,
  type CreateProjectRequest,
  type DeleteProjectBlocked,
  type DeliveryChange,
  type DeliveryRequest,
  type DeliveryStatus,
  type Instalment,
  type InstalmentPlanChange,
  type NewProjectBooking,
  type Project,
  type ProjectChange,
  type ProjectDetail,
  type ProjectEvent,
  type ProjectListResponse,
  type ProjectResponse,
  type ProjectStatus,
  type PutInstalmentsRequest,
  type UpdateProjectRequest,
  VERSION_CONFLICT,
} from '@shotroom/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MemberGuard } from './accounts';
import { recordActivity } from './activity';
import { checkBooking, writeBooking, type BookingRefusal } from './booking';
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
  refuseMove,
  sendPage,
  toDay,
  toPage,
  versionConflict,
  type Actor,
  type Page,
} from './crm-common';
import { doubleBooking, UNKNOWN_PHOTOGRAPHER } from './events';
import { fail } from './http';
import { noIdempotency, onceForKey, type IdempotencyStore } from './idempotency';
import type { PageCursor } from './images';
import {
  IllegalMove,
  isOverdue,
  moveDelivery,
  moveProjectStatus,
  planIsOpen,
  type Mover,
} from './state';

const INSTALMENT_SELECT = {
  id: true,
  number: true,
  dueDate: true,
  amountPaise: true,
  status: true,
  paidAt: true,
  version: true,
} satisfies Prisma.InstalmentSelect;

export const PROJECT_SELECT = {
  id: true,
  name: true,
  status: true,
  deliveryStatus: true,
  deliveryDueDate: true,
  weddingDate: true,
  totalPaise: true,
  retainUntil: true,
  notes: true,
  enquiryId: true,
  isImported: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  client: { select: { id: true, name: true, email: true, phone: true } },
  instalments: { select: { amountPaise: true, status: true } },
} satisfies Prisma.ProjectSelect;

export const EVENT_SELECT = {
  id: true,
  projectId: true,
  name: true,
  dateFrom: true,
  dateTo: true,
  startTime: true,
  venue: true,
  notes: true,
  status: true,
  version: true,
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
  orderBy: [{ dateFrom: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
  select: EVENT_SELECT,
} satisfies Prisma.Project$eventsArgs;

const INSTALMENTS = {
  orderBy: { number: 'asc' },
  select: INSTALMENT_SELECT,
} satisfies Prisma.Project$instalmentsArgs;

type ProjectRow = Prisma.ProjectGetPayload<{ select: typeof PROJECT_SELECT }>;
type EventRow = Prisma.EventGetPayload<{ select: typeof EVENT_SELECT }>;
type InstalmentRow = Prisma.InstalmentGetPayload<{ select: typeof INSTALMENT_SELECT }>;

export function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    deliveryStatus: row.deliveryStatus,
    deliveryDueDate: toDay(row.deliveryDueDate),
    weddingDate: toDay(row.weddingDate),
    totalPaise: row.totalPaise,
    paidPaise: planTotal(row.instalments.filter((item) => item.status === 'PAID')),
    retainUntil: toDay(row.retainUntil),
    notes: row.notes,
    client: row.client,
    isImported: row.isImported,
    enquiryId: row.enquiryId,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toEvent(row: EventRow): ProjectEvent {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    dateFrom: toDay(row.dateFrom),
    dateTo: toDay(row.dateTo),
    startTime: row.startTime,
    venue: row.venue,
    notes: row.notes,
    status: row.status,
    version: row.version,
    photographers: row.photographers.map(({ role, photographer }) => ({ ...photographer, role })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toInstalment(row: InstalmentRow, today: string): Instalment {
  const dueDate = toDay(row.dueDate)!;
  return {
    id: row.id,
    number: row.number,
    dueDate,
    amountPaise: row.amountPaise,
    status: row.status,
    overdue: isOverdue({ dueDate, status: row.status }, today),
    paidAt: row.paidAt?.toISOString() ?? null,
    version: row.version,
  };
}

export interface ProjectListFilter {
  companyId: string;
  status: ProjectStatus | null;
  deliveryStatus: DeliveryStatus | null;
  clientId: string | null;
  /** Wedding date range, both days counted. */
  from: string | null;
  to: string | null;
  after: PageCursor | null;
  limit: number;
}

/** What an edit of a versioned row comes back as. */
export type VersionedChange<T> =
  | { kind: 'saved'; row: T }
  | { kind: 'missing' }
  /** The version sent is not the row's: `current` is the row as it is now. */
  | { kind: 'stale'; current: T }
  /** The state helper refused the move. */
  | { kind: 'illegal'; error: IllegalMove };

export type InstalmentPlanResult =
  | VersionedChange<ProjectDetail>
  /** The plan does not add up to the total. */
  | { kind: 'plan-mismatch'; totalPaise: number; planPaise: number }
  /** An instalment is paid or part paid: the plan cannot be replaced. */
  | { kind: 'plan-locked' };

export type ProjectBooking = { kind: 'booked'; project: ProjectDetail } | BookingRefusal;

export interface ProjectRepo {
  list(filter: ProjectListFilter): Promise<Page<Project>>;
  /** With its events, instalments and who shoots them. Null when the studio has no such project. */
  find(companyId: string, projectId: string): Promise<ProjectDetail | null>;
  /** `by`: who asks, for the owner-only move to COMPLETED. */
  update(
    companyId: string,
    projectId: string,
    change: ProjectChange,
    actor: Actor,
    by: Mover,
  ): Promise<VersionedChange<ProjectDetail>>;
  /** Moves the delivery through the state helper, and logs it. */
  delivery(
    companyId: string,
    projectId: string,
    change: DeliveryChange,
    actor: Actor,
    by: Mover,
  ): Promise<VersionedChange<ProjectDetail>>;
  /** Replaces the instalment plan (and the total, when sent), while nothing is paid. */
  setInstalments(
    companyId: string,
    projectId: string,
    change: InstalmentPlanChange,
    actor: Actor,
  ): Promise<InstalmentPlanResult>;
  /** New project without an enquiry. */
  create(companyId: string, booking: NewProjectBooking, actor: Actor): Promise<ProjectBooking>;
  /** Soft-deletes a project that holds no photos. */
  remove(companyId: string, projectId: string): Promise<ProjectRemoval>;
}

export type ProjectRemoval =
  | { kind: 'deleted' }
  | { kind: 'missing' }
  /** It still holds this many photos that are not deleted. */
  | { kind: 'has-photos'; photoCount: number };

/** One project of one studio, with its events and instalments. */
export async function findProject(
  prisma: Pick<Db, 'project'>,
  companyId: string,
  projectId: string,
  today: string = istToday(),
): Promise<ProjectDetail | null> {
  const row = await prisma.project.findFirst({
    where: { id: projectId, companyId, deletedAt: null },
    select: { ...PROJECT_SELECT, events: EVENTS, instalments: INSTALMENTS },
  });
  if (!row) return null;
  const { instalments, events, ...rest } = row;
  return {
    ...toProject({ ...rest, instalments }),
    events: events.map(toEvent),
    instalments: instalments.map((item) => toInstalment(item, today)),
  };
}

const live = (companyId: string, projectId: string) => ({
  id: projectId,
  companyId,
  deletedAt: null,
});

export function createPrismaProjectRepo(prisma: Db): ProjectRepo {
  /** The answer to a write whose version did not match, or whose project is gone. */
  async function staleOrMissing(
    companyId: string,
    projectId: string,
  ): Promise<VersionedChange<ProjectDetail>> {
    const current = await findProject(prisma, companyId, projectId);
    return current ? { kind: 'stale', current } : { kind: 'missing' };
  }

  async function saved(
    companyId: string,
    projectId: string,
  ): Promise<VersionedChange<ProjectDetail>> {
    const row = await findProject(prisma, companyId, projectId);
    return row ? { kind: 'saved', row } : { kind: 'missing' };
  }

  return {
    async list({ companyId, status, deliveryStatus, clientId, from, to, after, limit }) {
      const rows = await prisma.project.findMany({
        where: {
          AND: [
            { companyId, deletedAt: null },
            status ? { status } : {},
            deliveryStatus ? { deliveryStatus } : {},
            clientId ? { clientId } : {},
            from ? { weddingDate: { gte: fromDay(from)! } } : {},
            to ? { weddingDate: { lte: fromDay(to)! } } : {},
            afterCursor(after),
          ],
        },
        orderBy: NEWEST_FIRST,
        take: limit + 1,
        select: PROJECT_SELECT,
      });
      return toPage(rows, limit, toProject);
    },

    find: (companyId, projectId) => findProject(prisma, companyId, projectId),

    async update(
      companyId,
      projectId,
      { version, status, weddingDate, deliveryDueDate, ...fields },
      actor,
      by,
    ) {
      const current = await prisma.project.findFirst({
        where: live(companyId, projectId),
        select: { status: true, deliveryStatus: true, version: true },
      });
      if (!current) return { kind: 'missing' };
      if (current.version !== version) return staleOrMissing(companyId, projectId);
      let nextStatus: ProjectStatus | undefined;
      try {
        nextStatus = status
          ? moveProjectStatus(current.status, status, {
              by,
              deliveryStatus: current.deliveryStatus,
            })
          : undefined;
      } catch (error) {
        if (error instanceof IllegalMove) return { kind: 'illegal', error };
        throw error;
      }
      const result = await prisma.project.updateMany({
        where: { ...live(companyId, projectId), version },
        data: {
          ...fields,
          ...(nextStatus ? { status: nextStatus } : {}),
          weddingDate: fromDay(weddingDate),
          deliveryDueDate: fromDay(deliveryDueDate),
          version: { increment: 1 },
          ...changedBy(actor.memberId),
        },
      });
      if (result.count === 0) return staleOrMissing(companyId, projectId);
      return saved(companyId, projectId);
    },

    async delivery(companyId, projectId, { version, deliveryStatus, reason }, actor, by) {
      const outcome = await prisma.$transaction(async (tx) => {
        const current = await tx.project.findFirst({
          where: live(companyId, projectId),
          select: { deliveryStatus: true, version: true },
        });
        if (!current) return { kind: 'missing' as const };
        if (current.version !== version) return { kind: 'stale' as const };
        let next: DeliveryStatus;
        try {
          next = moveDelivery(current.deliveryStatus, deliveryStatus, {
            by,
            reason: reason ?? null,
          });
        } catch (error) {
          if (error instanceof IllegalMove) return { kind: 'illegal' as const, error };
          throw error;
        }
        const result = await tx.project.updateMany({
          where: { ...live(companyId, projectId), version },
          data: { deliveryStatus: next, version: { increment: 1 }, ...changedBy(actor.memberId) },
        });
        if (result.count === 0) return { kind: 'stale' as const };
        await recordActivity(tx, {
          kind: 'delivery.changed',
          companyId,
          projectId,
          actor: { userId: actor.userId },
          payload: { from: current.deliveryStatus, to: next, reason: reason ?? null },
        });
        return { kind: 'saved' as const };
      });
      if (outcome.kind === 'saved') return saved(companyId, projectId);
      if (outcome.kind === 'stale') return staleOrMissing(companyId, projectId);
      return outcome;
    },

    async setInstalments(companyId, projectId, { version, totalPaise, instalments }, actor) {
      const outcome = await prisma.$transaction(async (tx) => {
        const current = await tx.project.findFirst({
          where: live(companyId, projectId),
          select: { totalPaise: true, version: true, instalments: { select: { status: true } } },
        });
        if (!current) return { kind: 'missing' as const };
        if (current.version !== version) return { kind: 'stale' as const };
        if (!planIsOpen(current.instalments.map((item) => item.status))) {
          return { kind: 'plan-locked' as const };
        }
        const total = totalPaise ?? current.totalPaise;
        const planPaise = planTotal(instalments);
        if (planPaise !== total) {
          return { kind: 'plan-mismatch' as const, totalPaise: total, planPaise };
        }
        const result = await tx.project.updateMany({
          where: { ...live(companyId, projectId), version },
          data: { totalPaise: total, version: { increment: 1 }, ...changedBy(actor.memberId) },
        });
        if (result.count === 0) return { kind: 'stale' as const };
        await tx.instalment.deleteMany({ where: { companyId, projectId } });
        await tx.instalment.createMany({
          data: instalments.map((item) => ({
            companyId,
            projectId,
            number: item.number,
            dueDate: fromDay(item.dueDate)!,
            amountPaise: item.amountPaise,
            ...madeBy(actor.memberId),
          })),
        });
        await recordActivity(tx, {
          kind: 'instalments.set',
          companyId,
          projectId,
          actor: { userId: actor.userId },
          payload: { count: instalments.length, totalPaise: total },
        });
        return { kind: 'saved' as const };
      });
      if (outcome.kind === 'saved') return saved(companyId, projectId);
      if (outcome.kind === 'stale') return staleOrMissing(companyId, projectId);
      return outcome;
    },

    async create(companyId, booking, actor) {
      const outcome = await prisma.$transaction(async (tx) => {
        const checked = await checkBooking(tx, companyId, booking);
        if (checked.refusal) return checked.refusal;
        const { projectId } = await writeBooking(
          tx,
          companyId,
          booking,
          checked.clashes,
          actor,
          null,
        );
        return { kind: 'written' as const, projectId };
      });
      if (outcome.kind !== 'written') return outcome;
      const project = await findProject(prisma, companyId, outcome.projectId);
      if (!project) throw new Error('a new project could not be read back');
      return { kind: 'booked', project };
    },

    async remove(companyId, projectId) {
      return prisma.$transaction(async (tx): Promise<ProjectRemoval> => {
        const where = live(companyId, projectId);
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

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** The 400 body for a plan that does not add up, in rupees. */
export function planMismatchBody(refusal: { totalPaise: number; planPaise: number }) {
  return {
    error: `The instalments add up to ${rupees(refusal.planPaise)}, not the total of ${rupees(refusal.totalPaise)}. Change an amount or the total.`,
    totalPaise: refusal.totalPaise,
    planPaise: refusal.planPaise,
  };
}

/** The answer to a booking that was refused (Confirm deal or New project). */
export function refuseBooking(refusal: BookingRefusal): { statusCode: number; body: unknown } {
  switch (refusal.kind) {
    case 'unknown-photographer':
      return { statusCode: 400, body: { error: UNKNOWN_PHOTOGRAPHER } };
    case 'double-booked':
      return { statusCode: 409, body: doubleBooking(refusal.clashes) };
    case 'plan-mismatch':
      return { statusCode: 400, body: planMismatchBody(refusal) };
    case 'missing-client':
      return { statusCode: 404, body: { error: 'Client not found.' } };
  }
}

/** Sends a versioned change's answer. */
export function sendChange<T>(
  reply: FastifyReply,
  result: VersionedChange<T>,
  notFound: string,
  wrap: (row: T) => unknown,
) {
  switch (result.kind) {
    case 'missing':
      return fail(reply, 404, notFound);
    case 'stale':
      return versionConflict(reply, wrap(result.current));
    case 'illegal':
      return refuseMove(reply, result.error);
    case 'saved':
      return reply.send(wrap(result.row));
  }
}

export function registerProjectRoutes(
  app: FastifyInstance,
  repo: ProjectRepo,
  guard: MemberGuard,
  /** For deleting: only the studio owner. */
  ownerGuard: MemberGuard = guard,
  idempotency: IdempotencyStore = noIdempotency,
) {
  // ?status=&deliveryStatus=&clientId=&from=&to=&cursor=
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/projects',
    async (request, reply): Promise<ProjectListResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const query = projectListQuerySchema.safeParse(request.query);
      if (!query.success) {
        const field = String(query.error.issues[0]?.path[0] ?? '');
        return fail(
          reply,
          400,
          field === 'status'
            ? 'Choose CONFIRMED, COMPLETED or CANCELLED.'
            : field === 'deliveryStatus'
              ? 'Choose AWAITING_EVENT, PHOTOS_IN, GALLERY_SENT or DELIVERED.'
              : field === 'from' || field === 'to'
                ? 'Send dates such as 2027-02-14.'
                : field === 'clientId'
                  ? 'That client does not exist.'
                  : 'That page does not exist. Reload the page.',
        );
      }
      const after = readCursor(query.data.cursor, reply);
      if (after === undefined) return reply;
      return sendPage(
        await repo.list({
          companyId: member.companyId,
          status: query.data.status ?? null,
          deliveryStatus: query.data.deliveryStatus ?? null,
          clientId: query.data.clientId ?? null,
          from: query.data.from ?? null,
          to: query.data.to ?? null,
          after,
          limit: CRM_PAGE_SIZE,
        }),
      );
    },
  );

  // New project without an enquiry: for a client of the studio, or a new one.
  app.post<{ Body: CreateProjectRequest }>('/projects', async (request, reply) => {
    const member = await guard(request, reply);
    if (!member) return reply;
    const booking = parseBody(createProjectRequestSchema, request.body, reply);
    if (!booking) return reply;
    return onceForKey(
      idempotency,
      request,
      reply,
      { companyId: member.companyId, scope: 'project.create', body: request.body },
      async () => {
        const result = await repo.create(member.companyId, booking, member);
        if (result.kind !== 'booked') return refuseBooking(result);
        return { statusCode: 201, body: { project: result.project } satisfies ProjectResponse };
      },
    );
  });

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
    async (request, reply) => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const change = parseBody(updateProjectRequestSchema, request.body, reply);
      if (!change) return reply;
      const { id } = request.params;
      const by: Mover = member.role === 'OWNER' ? 'owner' : 'member';
      const result = UUID.test(id)
        ? await repo.update(member.companyId, id, change, member, by)
        : ({ kind: 'missing' } as const);
      return sendChange(reply, result, 'Project not found.', (project) => ({ project }));
    },
  );

  app.patch<{ Params: { id: string }; Body: DeliveryRequest }>(
    '/projects/:id/delivery',
    async (request, reply) => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const change = parseBody(deliveryRequestSchema, request.body, reply);
      if (!change) return reply;
      const { id } = request.params;
      const by: Mover = member.role === 'OWNER' ? 'owner' : 'member';
      const result = UUID.test(id)
        ? await repo.delivery(member.companyId, id, change, member, by)
        : ({ kind: 'missing' } as const);
      return sendChange(reply, result, 'Project not found.', (project) => ({ project }));
    },
  );

  app.put<{ Params: { id: string }; Body: PutInstalmentsRequest }>(
    '/projects/:id/instalments',
    async (request, reply) => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const change = parseBody(putInstalmentsRequestSchema, request.body, reply);
      if (!change) return reply;
      const { id } = request.params;
      if (!UUID.test(id)) return fail(reply, 404, 'Project not found.');
      return onceForKey(
        idempotency,
        request,
        reply,
        { companyId: member.companyId, scope: `project.instalments:${id}`, body: request.body },
        async () => {
          const result = await repo.setInstalments(member.companyId, id, change, member);
          switch (result.kind) {
            case 'plan-mismatch':
              return { statusCode: 400, body: planMismatchBody(result) };
            case 'plan-locked':
              return {
                statusCode: 409,
                body: { error: 'An instalment is already paid, so the plan cannot change.' },
              };
            case 'missing':
              return { statusCode: 404, body: { error: 'Project not found.' } };
            case 'stale':
              return {
                statusCode: 409,
                body: { error: VERSION_CONFLICT, current: { project: result.current } },
              };
            case 'illegal':
              return { statusCode: result.error.statusCode, body: { error: result.error.message } };
            case 'saved':
              return { statusCode: 200, body: { project: result.row } satisfies ProjectResponse };
          }
        },
      );
    },
  );

  // Only an empty project can go.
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
        error: `This project still has ${photos}. Move or delete them first.`,
        photoCount: result.photoCount,
      } satisfies DeleteProjectBlocked);
    }
    return reply.code(204).send();
  });
}
