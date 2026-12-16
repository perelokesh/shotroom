// Events: the parts of a project, each on its own day (the haldi, the ceremony, the reception), and
// who shoots them. Photos can be put under an event. Any member of the studio can change them.
import type { Db, Prisma } from '@shotroom/db';
import {
  createEventRequestSchema,
  updateEventRequestSchema,
  updateImageRequestSchema,
  type CreateEventRequest,
  type EventEdit,
  type EventResponse,
  type NewEvent,
  type ProjectEvent,
  type UpdateEventRequest,
  type UpdateImageRequest,
  type UpdateImageResponse,
} from '@shotroom/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MemberGuard } from './accounts';
import { UUID, fromDay, parseBody } from './crm-common';
import { fail } from './http';
import { EVENT_SELECT, toEvent } from './projects';

type Assignment = { photographerId: string; role?: string | null };

export type EventChange =
  | { kind: 'saved'; event: ProjectEvent }
  | { kind: 'missing' }
  /** A photographer is not on this studio's team, or was taken off it. */
  | { kind: 'unknown-photographer' };

export type ImageEventChange =
  | { kind: 'saved'; image: { id: string; eventId: string | null } }
  | { kind: 'missing-image' }
  | { kind: 'missing-event' };

export interface EventRepo {
  /** `missing`: the studio has no such project. */
  create(companyId: string, projectId: string, data: NewEvent): Promise<EventChange>;
  update(companyId: string, eventId: string, change: EventEdit): Promise<EventChange>;
  /** Soft-deletes the event; its photos are no longer under any event. False when there is none. */
  remove(companyId: string, eventId: string): Promise<boolean>;
  /** Puts a photo of the studio under one of its events, or (null) under none. */
  setImageEvent(
    companyId: string,
    imageId: string,
    eventId: string | null,
  ): Promise<ImageEventChange>;
}

/** An event of the studio, in a project that still exists. */
const liveEvent = (companyId: string, eventId: string): Prisma.EventWhereInput => ({
  id: eventId,
  companyId,
  deletedAt: null,
  project: { deletedAt: null },
});

export function createPrismaEventRepo(prisma: Db): EventRepo {
  type Tx = Parameters<Parameters<Db['$transaction']>[0]>[0];

  /**
   * True when every photographer is on the studio's team. Someone taken off the team may stay on
   * an event they were already on (`eventId`), but cannot be added to another.
   */
  async function canAssign(tx: Tx, companyId: string, list: Assignment[], eventId?: string) {
    if (list.length === 0) return true;
    const found = await tx.photographer.count({
      where: {
        id: { in: list.map((item) => item.photographerId) },
        companyId,
        OR: [{ active: true }, ...(eventId ? [{ events: { some: { eventId } } }] : [])],
      },
    });
    return found === list.length;
  }

  const assignments = (companyId: string, list: Assignment[]) =>
    list.map(({ photographerId, role }) => ({ photographerId, role: role ?? null, companyId }));

  async function read(companyId: string, eventId: string): Promise<EventChange> {
    const row = await prisma.event.findFirst({
      where: liveEvent(companyId, eventId),
      select: EVENT_SELECT,
    });
    return row ? { kind: 'saved', event: toEvent(row) } : { kind: 'missing' };
  }

  return {
    async create(companyId, projectId, { photographers = [], date, ...fields }) {
      const outcome = await prisma.$transaction(async (tx) => {
        const project = await tx.project.findFirst({
          where: { id: projectId, companyId, deletedAt: null },
          select: { id: true },
        });
        if (!project) return { kind: 'missing' as const };
        if (!(await canAssign(tx, companyId, photographers))) {
          return { kind: 'unknown-photographer' as const };
        }
        const event = await tx.event.create({
          data: {
            ...fields,
            date: fromDay(date),
            companyId,
            projectId,
            photographers: { create: assignments(companyId, photographers) },
          },
          select: { id: true },
        });
        return { kind: 'created' as const, id: event.id };
      });
      return outcome.kind === 'created' ? read(companyId, outcome.id) : outcome;
    },

    async update(companyId, eventId, { photographers, date, ...fields }) {
      const outcome = await prisma
        .$transaction(async (tx) => {
          const result = await tx.event.updateMany({
            where: liveEvent(companyId, eventId),
            data: { ...fields, date: fromDay(date) },
          });
          if (result.count === 0) return 'missing' as const;
          if (photographers) {
            if (!(await canAssign(tx, companyId, photographers, eventId))) {
              // Throwing rolls back the change above as well.
              throw new UnknownPhotographer();
            }
            await tx.eventPhotographer.deleteMany({ where: { eventId, companyId } });
            await tx.eventPhotographer.createMany({
              data: assignments(companyId, photographers).map((row) => ({ ...row, eventId })),
            });
          }
          return 'saved' as const;
        })
        .catch((error: unknown) => {
          if (error instanceof UnknownPhotographer) return 'unknown-photographer' as const;
          throw error;
        });
      if (outcome === 'missing') return { kind: 'missing' };
      if (outcome === 'unknown-photographer') return { kind: 'unknown-photographer' };
      return read(companyId, eventId);
    },

    async remove(companyId, eventId) {
      return prisma.$transaction(async (tx) => {
        const result = await tx.event.updateMany({
          where: liveEvent(companyId, eventId),
          data: { deletedAt: new Date() },
        });
        if (result.count === 0) return false;
        await tx.image.updateMany({ where: { eventId, companyId }, data: { eventId: null } });
        return true;
      });
    },

    async setImageEvent(companyId, imageId, eventId) {
      if (eventId) {
        const event = await prisma.event.findFirst({
          where: liveEvent(companyId, eventId),
          select: { id: true },
        });
        if (!event) return { kind: 'missing-event' };
      }
      const result = await prisma.image.updateMany({
        where: { id: imageId, companyId, deletedAt: null },
        data: { eventId },
      });
      if (result.count === 0) return { kind: 'missing-image' };
      return { kind: 'saved', image: { id: imageId, eventId } };
    },
  };
}

class UnknownPhotographer extends Error {}

const UNKNOWN_PHOTOGRAPHER =
  'A photographer is not on your team. Add them under Team first, or check they are still on it.';

export function registerEventRoutes(app: FastifyInstance, repo: EventRepo, guard: MemberGuard) {
  app.post<{ Params: { id: string }; Body: CreateEventRequest }>(
    '/projects/:id/events',
    async (request, reply): Promise<EventResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const data = parseBody(createEventRequestSchema, request.body, reply);
      if (!data) return reply;
      const { id } = request.params;
      const result = UUID.test(id)
        ? await repo.create(member.companyId, id, data)
        : ({ kind: 'missing' } as const);
      if (result.kind === 'missing') return fail(reply, 404, 'Project not found.');
      if (result.kind === 'unknown-photographer') return fail(reply, 400, UNKNOWN_PHOTOGRAPHER);
      return reply.code(201).send({ event: result.event });
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdateEventRequest }>(
    '/events/:id',
    async (request, reply): Promise<EventResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const change = parseBody(updateEventRequestSchema, request.body, reply);
      if (!change) return reply;
      const { id } = request.params;
      const result = UUID.test(id)
        ? await repo.update(member.companyId, id, change)
        : ({ kind: 'missing' } as const);
      if (result.kind === 'missing') return fail(reply, 404, 'Event not found.');
      if (result.kind === 'unknown-photographer') return fail(reply, 400, UNKNOWN_PHOTOGRAPHER);
      return { event: result.event };
    },
  );

  app.delete<{ Params: { id: string } }>('/events/:id', async (request, reply) => {
    const member = await guard(request, reply);
    if (!member) return reply;
    const { id } = request.params;
    const removed = UUID.test(id) && (await repo.remove(member.companyId, id));
    if (!removed) return fail(reply, 404, 'Event not found.');
    return reply.code(204).send();
  });

  app.patch<{ Params: { imageId: string }; Body: UpdateImageRequest }>(
    '/images/:imageId',
    async (request, reply): Promise<UpdateImageResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const body = parseBody(updateImageRequestSchema, request.body, reply);
      if (!body) return reply;
      const { imageId } = request.params;
      const result = UUID.test(imageId)
        ? await repo.setImageEvent(member.companyId, imageId, body.eventId)
        : ({ kind: 'missing-image' } as const);
      if (result.kind === 'missing-image') return fail(reply, 404, 'Photo not found.');
      if (result.kind === 'missing-event') return fail(reply, 400, 'Event not found.');
      return { image: result.image };
    },
  );
}
