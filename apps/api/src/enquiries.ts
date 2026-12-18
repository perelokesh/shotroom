// Enquiries: people asking the studio about a shoot. In MVP 1 the studio types them in. Converting
// one books it: it makes (or finds) the client, the project, its first event and team, and its
// instalment plan, in one transaction and only once. The status changes only through the state
// helper (./state/enquiry.ts); every edit sends the version it read.
import type { Db, Prisma } from '@shotroom/db';
import {
  convertEnquiryRequestSchema,
  createEnquiryRequestSchema,
  defaultProjectNameOf,
  enquiryStatusRequestSchema,
  enquiryStatusSchema,
  updateEnquiryRequestSchema,
  type ConvertEnquiryRequest,
  type ConvertEnquiryResponse,
  type CreateEnquiryRequest,
  type DealConfirmation,
  type Enquiry,
  type EnquiryChange,
  type EnquiryListResponse,
  type EnquiryResponse,
  type EnquiryStatus,
  type EnquiryStatusChange,
  type EnquiryStatusRequest,
  type NewEnquiry,
  type ProjectDetail,
  type UpdateEnquiryRequest,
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
  isUniqueViolation,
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
import { noIdempotency, onceForKey, type IdempotencyStore } from './idempotency';
import type { PageCursor } from './images';
import { findProject, refuseBooking, sendChange, type VersionedChange } from './projects';
import { IllegalMove, bookEnquiry, moveEnquiry } from './state';

const ENQUIRY_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  source: true,
  eventType: true,
  requestedDates: true,
  eventDate: true,
  location: true,
  message: true,
  quoteAmountPaise: true,
  followUpAt: true,
  status: true,
  lostReason: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  project: { select: { id: true } },
} satisfies Prisma.EnquirySelect;

type EnquiryRow = Prisma.EnquiryGetPayload<{ select: typeof ENQUIRY_SELECT }>;

function toEnquiry(row: EnquiryRow): Enquiry {
  const { project, eventDate, followUpAt, createdAt, updatedAt, ...rest } = row;
  return {
    ...rest,
    eventDate: toDay(eventDate),
    followUpAt: toDay(followUpAt),
    convertedProjectId: project?.id ?? null,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
}

export type EnquiryConversion =
  | { kind: 'converted'; enquiry: Enquiry; project: ProjectDetail }
  | { kind: 'missing' }
  | { kind: 'already-converted' }
  | BookingRefusal;

export interface EnquiryRepo {
  list(query: {
    companyId: string;
    status: EnquiryStatus | null;
    /** Matches the name, email or phone. */
    search: string | null;
    after: PageCursor | null;
    limit: number;
  }): Promise<Page<Enquiry>>;
  find(companyId: string, enquiryId: string): Promise<Enquiry | null>;
  /** Logs "enquiry logged" in the same transaction. */
  create(companyId: string, data: NewEnquiry, actor: Actor): Promise<Enquiry>;
  update(
    companyId: string,
    enquiryId: string,
    change: EnquiryChange,
    actor: Actor,
  ): Promise<VersionedChange<Enquiry>>;
  /** Moves the status through the state helper, and logs it. */
  setStatus(
    companyId: string,
    enquiryId: string,
    change: EnquiryStatusChange,
    actor: Actor,
  ): Promise<VersionedChange<Enquiry>>;
  /**
   * In one transaction: checks the booking (team, clashes, plan), claims the enquiry (BOOKED, once),
   * and writes the client, project, first event, team and instalments, with their activity lines.
   */
  convert(
    companyId: string,
    enquiryId: string,
    deal: DealConfirmation,
    actor: Actor,
  ): Promise<EnquiryConversion>;
}

/** "Priya & Arjun, Wedding", or just the name when the kind of shoot is not known. */
export function defaultProjectName(enquiry: { name: string; eventType: string | null }): string {
  // The web app's "Confirm deal" form offers the same name.
  return defaultProjectNameOf(enquiry);
}

const days = (data: { eventDate?: string | null; followUpAt?: string | null }) => ({
  eventDate: fromDay(data.eventDate),
  followUpAt: fromDay(data.followUpAt),
});

export function createPrismaEnquiryRepo(prisma: Db): EnquiryRepo {
  const find = async (companyId: string, enquiryId: string) => {
    const row = await prisma.enquiry.findFirst({
      where: { id: enquiryId, companyId, deletedAt: null },
      select: ENQUIRY_SELECT,
    });
    return row ? toEnquiry(row) : null;
  };
  const staleOrMissing = async (
    companyId: string,
    enquiryId: string,
  ): Promise<VersionedChange<Enquiry>> => {
    const current = await find(companyId, enquiryId);
    return current ? { kind: 'stale', current } : { kind: 'missing' };
  };
  const saved = async (companyId: string, enquiryId: string): Promise<VersionedChange<Enquiry>> => {
    const row = await find(companyId, enquiryId);
    return row ? { kind: 'saved', row } : { kind: 'missing' };
  };

  return {
    async list({ companyId, status, search, after, limit }) {
      const words = search?.trim();
      const rows = await prisma.enquiry.findMany({
        where: {
          AND: [
            { companyId, deletedAt: null },
            status ? { status } : {},
            words
              ? {
                  OR: [
                    { name: { contains: words, mode: 'insensitive' } },
                    { email: { contains: words.toLowerCase() } },
                    { phone: { contains: words.replace(/\s/g, '') } },
                  ],
                }
              : {},
            afterCursor(after),
          ],
        },
        orderBy: NEWEST_FIRST,
        take: limit + 1,
        select: ENQUIRY_SELECT,
      });
      return toPage(rows, limit, toEnquiry);
    },

    find,

    async create(companyId, data, actor) {
      return prisma.$transaction(async (tx) => {
        const row = await tx.enquiry.create({
          data: { ...data, ...days(data), companyId, ...madeBy(actor.memberId) },
          select: ENQUIRY_SELECT,
        });
        await recordActivity(tx, {
          kind: 'enquiry.logged',
          companyId,
          actor: { userId: actor.userId },
          payload: { enquiryId: row.id, name: row.name },
        });
        return toEnquiry(row);
      });
    },

    async update(companyId, enquiryId, { version, ...change }, actor) {
      const result = await prisma.enquiry.updateMany({
        where: { id: enquiryId, companyId, deletedAt: null, version },
        data: {
          ...change,
          ...days(change),
          version: { increment: 1 },
          ...changedBy(actor.memberId),
        },
      });
      if (result.count === 0) return staleOrMissing(companyId, enquiryId);
      return saved(companyId, enquiryId);
    },

    async setStatus(companyId, enquiryId, { version, status, lostReason }, actor) {
      const outcome = await prisma.$transaction(async (tx) => {
        const current = await tx.enquiry.findFirst({
          where: { id: enquiryId, companyId, deletedAt: null },
          select: { status: true, version: true, name: true },
        });
        if (!current) return { kind: 'missing' as const };
        if (current.version !== version) return { kind: 'stale' as const };
        let next: ReturnType<typeof moveEnquiry>;
        try {
          next = moveEnquiry(current.status, status, lostReason ?? null);
        } catch (error) {
          if (error instanceof IllegalMove) return { kind: 'illegal' as const, error };
          throw error;
        }
        const result = await tx.enquiry.updateMany({
          where: { id: enquiryId, companyId, deletedAt: null, version },
          data: { ...next, version: { increment: 1 }, ...changedBy(actor.memberId) },
        });
        if (result.count === 0) return { kind: 'stale' as const };
        await recordActivity(tx, {
          kind: 'enquiry.status_changed',
          companyId,
          actor: { userId: actor.userId },
          payload: {
            enquiryId,
            name: current.name,
            from: current.status,
            to: next.status,
            lostReason: next.lostReason,
          },
        });
        return { kind: 'saved' as const };
      });
      if (outcome.kind === 'saved') return saved(companyId, enquiryId);
      if (outcome.kind === 'stale') return staleOrMissing(companyId, enquiryId);
      return outcome;
    },

    async convert(companyId, enquiryId, deal, actor) {
      let projectId: string;
      try {
        const outcome = await prisma.$transaction(async (tx) => {
          const enquiry = await tx.enquiry.findFirst({
            where: { id: enquiryId, companyId, deletedAt: null },
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              eventType: true,
              eventDate: true,
              status: true,
            },
          });
          if (!enquiry) return { kind: 'missing' as const };
          if (enquiry.status === 'BOOKED') return { kind: 'already-converted' as const };
          // Everything is checked before the first write, so a refusal saves nothing.
          const checked = await checkBooking(tx, companyId, deal);
          if (checked.refusal) return checked.refusal;
          // Claims the enquiry. A second conversion running at the same moment waits for this row
          // and then finds it BOOKED, so only one project is ever made.
          const claimed = await tx.enquiry.updateMany({
            where: { id: enquiryId, companyId, deletedAt: null, status: { not: 'BOOKED' } },
            data: {
              status: bookEnquiry(enquiry.status),
              version: { increment: 1 },
              ...changedBy(actor.memberId),
            },
          });
          if (claimed.count === 0) return { kind: 'already-converted' as const };
          const written = await writeBooking(tx, companyId, deal, checked.clashes, actor, enquiry);
          return { kind: 'converted' as const, projectId: written.projectId };
        });
        if (outcome.kind !== 'converted') return outcome;
        projectId = outcome.projectId;
      } catch (error) {
        // The enquiry already has a project (Project.enquiryId is unique).
        if (isUniqueViolation(error)) return { kind: 'already-converted' };
        throw error;
      }
      const [enquiry, project] = await Promise.all([
        find(companyId, enquiryId),
        findProject(prisma, companyId, projectId),
      ]);
      if (!enquiry || !project) throw new Error('a converted enquiry could not be read back');
      return { kind: 'converted', enquiry, project };
    },
  };
}

export function registerEnquiryRoutes(
  app: FastifyInstance,
  repo: EnquiryRepo,
  guard: MemberGuard,
  idempotency: IdempotencyStore = noIdempotency,
) {
  // ?status=NEW&q=priya&cursor=...
  app.get<{ Querystring: { status?: string; q?: string; cursor?: string } }>(
    '/enquiries',
    async (request, reply): Promise<EnquiryListResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const status = request.query.status
        ? enquiryStatusSchema.safeParse(request.query.status)
        : null;
      if (status && !status.success) {
        return fail(reply, 400, 'Choose NEW, TALKING, BOOKED or NOT_BOOKED.');
      }
      const search = request.query.q?.trim().slice(0, 100) || null;
      const after = readCursor(request.query.cursor, reply);
      if (after === undefined) return reply;
      return sendPage(
        await repo.list({
          companyId: member.companyId,
          status: status?.data ?? null,
          search,
          after,
          limit: CRM_PAGE_SIZE,
        }),
      );
    },
  );

  app.post<{ Body: CreateEnquiryRequest }>(
    '/enquiries',
    async (request, reply): Promise<EnquiryResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const data = parseBody(createEnquiryRequestSchema, request.body, reply);
      if (!data) return reply;
      const enquiry = await repo.create(member.companyId, data, member);
      return reply.code(201).send({ enquiry });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/enquiries/:id',
    async (request, reply): Promise<EnquiryResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const { id } = request.params;
      const enquiry = UUID.test(id) ? await repo.find(member.companyId, id) : null;
      if (!enquiry) return fail(reply, 404, 'Enquiry not found.');
      return { enquiry };
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdateEnquiryRequest }>(
    '/enquiries/:id',
    async (request, reply) => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const change = parseBody(updateEnquiryRequestSchema, request.body, reply);
      if (!change) return reply;
      const { id } = request.params;
      const result = UUID.test(id)
        ? await repo.update(member.companyId, id, change, member)
        : ({ kind: 'missing' } as const);
      return sendChange(reply, result, 'Enquiry not found.', (enquiry) => ({ enquiry }));
    },
  );

  app.post<{ Params: { id: string }; Body: EnquiryStatusRequest }>(
    '/enquiries/:id/status',
    async (request, reply) => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const change = parseBody(enquiryStatusRequestSchema, request.body, reply);
      if (!change) return reply;
      const { id } = request.params;
      const result = UUID.test(id)
        ? await repo.setStatus(member.companyId, id, change, member)
        : ({ kind: 'missing' } as const);
      return sendChange(reply, result, 'Enquiry not found.', (enquiry) => ({ enquiry }));
    },
  );

  app.post<{ Params: { id: string }; Body: ConvertEnquiryRequest }>(
    '/enquiries/:id/convert',
    async (request, reply) => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const body = parseBody(convertEnquiryRequestSchema, request.body, reply);
      if (!body) return reply;
      const { id } = request.params;
      if (!UUID.test(id)) return fail(reply, 404, 'Enquiry not found.');
      return onceForKey(
        idempotency,
        request,
        reply,
        { companyId: member.companyId, scope: `enquiry.convert:${id}`, body: request.body },
        async () => {
          const result = await repo.convert(member.companyId, id, body, member);
          switch (result.kind) {
            case 'missing':
              return { statusCode: 404, body: { error: 'Enquiry not found.' } };
            case 'already-converted':
              return {
                statusCode: 409,
                body: { error: 'This enquiry is already booked as a project.' },
              };
            case 'converted':
              return {
                statusCode: 201,
                body: {
                  enquiry: result.enquiry,
                  project: result.project,
                } satisfies ConvertEnquiryResponse,
              };
            default:
              return refuseBooking(result);
          }
        },
      );
    },
  );
}
