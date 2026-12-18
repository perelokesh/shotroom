// Enquiries: people asking the studio about a shoot. In MVP 1 the studio types them in. Converting
// one books it: it makes (or finds) the client and makes a project.
import type { Db, Prisma } from '@shotroom/db';
import {
  convertEnquiryRequestSchema,
  createEnquiryRequestSchema,
  defaultProjectNameOf,
  enquiryStatusSchema,
  updateEnquiryRequestSchema,
  type ConvertEnquiryRequest,
  type ConvertEnquiryResponse,
  type CreateEnquiryRequest,
  type DealConfirmation,
  type EventClash,
  type Enquiry,
  type EnquiryListResponse,
  type EnquiryResponse,
  type EnquiryChange,
  type EnquiryStatus,
  type NewEnquiry,
  type ProjectDetail,
  type UpdateEnquiryRequest,
} from '@shotroom/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MemberGuard } from './accounts';
import {
  CRM_PAGE_SIZE,
  NEWEST_FIRST,
  UUID,
  afterCursor,
  fromDay,
  isUniqueViolation,
  parseBody,
  readCursor,
  sendPage,
  toDay,
  toPage,
  type Page,
} from './crm-common';
import { fail } from './http';
import type { PageCursor } from './images';
import { recordActivity } from './activity';
import {
  UNKNOWN_PHOTOGRAPHER,
  assignmentRows,
  canAssign,
  doubleBooking,
  findClashes,
} from './events';
import { findProject } from './projects';

const ENQUIRY_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  eventType: true,
  eventDate: true,
  location: true,
  message: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  project: { select: { id: true } },
} satisfies Prisma.EnquirySelect;

type EnquiryRow = Prisma.EnquiryGetPayload<{ select: typeof ENQUIRY_SELECT }>;

function toEnquiry(row: EnquiryRow): Enquiry {
  const { project, eventDate, createdAt, updatedAt, ...rest } = row;
  return {
    ...rest,
    eventDate: toDay(eventDate),
    projectId: project?.id ?? null,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
}

export type EnquiryUpdate =
  | { kind: 'updated'; enquiry: Enquiry }
  | { kind: 'missing' }
  /** Its status cannot change: it was converted into a project. */
  | { kind: 'booked' };

export type EnquiryConversion =
  | { kind: 'converted'; enquiry: Enquiry; project: ProjectDetail }
  | { kind: 'missing' }
  | { kind: 'already-converted' }
  /** A photographer of the first event is not on the studio's team. Nothing was saved. */
  | { kind: 'unknown-photographer' }
  /** Someone on the first event is on another event that day. Nothing was saved. */
  | { kind: 'double-booked'; clashes: EventClash[] };

export interface EnquiryRepo {
  list(query: {
    companyId: string;
    status: EnquiryStatus | null;
    after: PageCursor | null;
    limit: number;
  }): Promise<Page<Enquiry>>;
  find(companyId: string, enquiryId: string): Promise<Enquiry | null>;
  create(companyId: string, data: NewEnquiry): Promise<Enquiry>;
  update(companyId: string, enquiryId: string, change: EnquiryChange): Promise<EnquiryUpdate>;
  /**
   * In one transaction: finds the studio's client with the enquiry's email (or makes one), makes a
   * project for that client linked to the enquiry, and marks the enquiry BOOKED. Only once. The
   * activity log gets a "deal confirmed" line in the same transaction, naming `actorUserId`.
   *
   * `deal` may name the project, give the client's details (otherwise the enquiry's), and add the
   * first event with its team, which is checked for double booking first.
   */
  convert(
    companyId: string,
    enquiryId: string,
    deal?: DealConfirmation,
    actorUserId?: string,
  ): Promise<EnquiryConversion>;
}

/** "Priya & Arjun, Wedding", or just the name when the kind of shoot is not known. */
export function defaultProjectName(enquiry: { name: string; eventType: string | null }): string {
  // The web app's "Confirm deal" form offers the same name.
  return defaultProjectNameOf(enquiry);
}

export function createPrismaEnquiryRepo(prisma: Db): EnquiryRepo {
  const find = async (companyId: string, enquiryId: string) => {
    const row = await prisma.enquiry.findFirst({
      where: { id: enquiryId, companyId, deletedAt: null },
      select: ENQUIRY_SELECT,
    });
    return row ? toEnquiry(row) : null;
  };

  return {
    async list({ companyId, status, after, limit }) {
      const rows = await prisma.enquiry.findMany({
        where: {
          AND: [{ companyId, deletedAt: null }, status ? { status } : {}, afterCursor(after)],
        },
        orderBy: NEWEST_FIRST,
        take: limit + 1,
        select: ENQUIRY_SELECT,
      });
      return toPage(rows, limit, toEnquiry);
    },

    find,

    async create(companyId, data) {
      const row = await prisma.enquiry.create({
        data: { ...data, companyId, eventDate: fromDay(data.eventDate) },
        select: ENQUIRY_SELECT,
      });
      return toEnquiry(row);
    },

    async update(companyId, enquiryId, change) {
      const where: Prisma.EnquiryWhereInput = { id: enquiryId, companyId, deletedAt: null };
      // A booked enquiry keeps BOOKED: its project exists.
      const result = await prisma.enquiry.updateMany({
        where: change.status ? { ...where, status: { not: 'BOOKED' } } : where,
        data: { ...change, eventDate: fromDay(change.eventDate) },
      });
      if (result.count === 0) {
        return (await find(companyId, enquiryId)) ? { kind: 'booked' } : { kind: 'missing' };
      }
      const enquiry = await find(companyId, enquiryId);
      return enquiry ? { kind: 'updated', enquiry } : { kind: 'missing' };
    },

    async convert(companyId, enquiryId, deal = {}, actorUserId) {
      const { projectName, firstEvent, allowDoubleBooking } = deal;
      let projectId: string;
      try {
        const outcome = await prisma.$transaction(async (tx) => {
          const enquiry = await tx.enquiry.findFirst({
            where: { id: enquiryId, companyId, deletedAt: null },
            select: { name: true, email: true, phone: true, eventType: true, eventDate: true },
          });
          if (!enquiry) return { kind: 'missing' as const };

          // The first event's team is checked before anything is written, so a refusal saves nothing.
          const crew = firstEvent?.photographers ?? [];
          if (firstEvent) {
            if (!(await canAssign(tx, companyId, crew))) {
              return { kind: 'unknown-photographer' as const };
            }
            if (!allowDoubleBooking) {
              const clashes = await findClashes(
                tx,
                companyId,
                { date: firstEvent.date ?? null, days: firstEvent.days ?? 1 },
                crew.map((item) => item.photographerId),
              );
              if (clashes.length > 0) return { kind: 'double-booked' as const, clashes };
            }
          }
          // Claims the enquiry. A second conversion running at the same moment waits for this row
          // and then finds it BOOKED, so only one project is ever made.
          const claimed = await tx.enquiry.updateMany({
            where: { id: enquiryId, companyId, deletedAt: null, status: { not: 'BOOKED' } },
            data: { status: 'BOOKED' },
          });
          if (claimed.count === 0) return { kind: 'already-converted' as const };

          // The same email in one studio is the same client (stored in lower case on both sides),
          // reused as it is.
          const details = deal.client ?? enquiry;
          const contact = { name: details.name, phone: details.phone ?? null };
          const client = details.email
            ? await tx.client.upsert({
                where: { companyId_email: { companyId, email: details.email } },
                create: { companyId, ...contact, email: details.email },
                update: {},
                select: { id: true, name: true },
              })
            : await tx.client.create({
                data: { companyId, ...contact },
                select: { id: true, name: true },
              });
          const project = await tx.project.create({
            data: {
              companyId,
              clientId: client.id,
              enquiryId,
              name: projectName ?? defaultProjectName(enquiry),
              date: firstEvent?.date ? fromDay(firstEvent.date) : enquiry.eventDate,
            },
            select: { id: true },
          });
          const actor = actorUserId ? { userId: actorUserId } : null;
          await recordActivity(tx, {
            kind: 'deal.confirmed',
            companyId,
            projectId: project.id,
            actor,
            payload: { enquiryId, clientName: client.name },
          });
          if (firstEvent) {
            const { photographers: _, date, ...fields } = firstEvent;
            const event = await tx.event.create({
              data: {
                ...fields,
                date: fromDay(date),
                companyId,
                projectId: project.id,
                photographers: { create: assignmentRows(companyId, crew) },
              },
              select: { id: true, name: true },
            });
            await recordActivity(tx, {
              kind: 'event.added',
              companyId,
              projectId: project.id,
              eventId: event.id,
              actor,
              payload: { name: event.name },
            });
          }
          return { kind: 'converted' as const, projectId: project.id };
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

export function registerEnquiryRoutes(app: FastifyInstance, repo: EnquiryRepo, guard: MemberGuard) {
  // ?status=NEW&cursor=...
  app.get<{ Querystring: { status?: string; cursor?: string } }>(
    '/enquiries',
    async (request, reply): Promise<EnquiryListResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const status = request.query.status
        ? enquiryStatusSchema.safeParse(request.query.status)
        : null;
      if (status && !status.success) {
        return fail(reply, 400, 'Choose NEW, CONTACTED, QUOTED, BOOKED or LOST.');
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

  app.post<{ Body: CreateEnquiryRequest }>(
    '/enquiries',
    async (request, reply): Promise<EnquiryResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const data = parseBody(createEnquiryRequestSchema, request.body, reply);
      if (!data) return reply;
      const enquiry = await repo.create(member.companyId, data);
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
    async (request, reply): Promise<EnquiryResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const change = parseBody(updateEnquiryRequestSchema, request.body, reply);
      if (!change) return reply;
      const { id } = request.params;
      const result = UUID.test(id)
        ? await repo.update(member.companyId, id, change)
        : ({ kind: 'missing' } as const);
      if (result.kind === 'missing') return fail(reply, 404, 'Enquiry not found.');
      if (result.kind === 'booked') {
        return fail(reply, 409, 'This enquiry is booked. Change its project instead.');
      }
      return { enquiry: result.enquiry };
    },
  );

  app.post<{ Params: { id: string }; Body: ConvertEnquiryRequest }>(
    '/enquiries/:id/convert',
    async (request, reply): Promise<ConvertEnquiryResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const body = parseBody(convertEnquiryRequestSchema, request.body, reply);
      if (!body) return reply;
      const { id } = request.params;
      const result = UUID.test(id)
        ? await repo.convert(member.companyId, id, body, member.userId)
        : ({ kind: 'missing' } as const);
      if (result.kind === 'missing') return fail(reply, 404, 'Enquiry not found.');
      if (result.kind === 'already-converted') {
        return fail(reply, 409, 'This enquiry is already booked as a project.');
      }
      if (result.kind === 'unknown-photographer') return fail(reply, 400, UNKNOWN_PHOTOGRAPHER);
      if (result.kind === 'double-booked') {
        return reply.code(409).send(doubleBooking(result.clashes));
      }
      return reply.code(201).send({ enquiry: result.enquiry, project: result.project });
    },
  );
}
