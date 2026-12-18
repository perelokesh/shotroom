// Events: the parts of a project, each on its own day (the haldi, the ceremony, the reception), and
// who shoots them. Photos move between projects and are put under an event of their project here.
// Any member of the studio can change them.
import type { Db, Prisma } from '@shotroom/db';
import {
  EVENT_MAX_DAYS,
  MOVE_IMAGES_MAX,
  createEventRequestSchema,
  eventDays,
  eventsOverlap,
  type DoubleBookingResponse,
  type EventClash,
  moveImagesRequestSchema,
  updateEventRequestSchema,
  updateImageRequestSchema,
  type CreateEventRequest,
  type EventEdit,
  type EventResponse,
  type MoveImagesRequest,
  type MoveImagesResponse,
  type NewEvent,
  type ProjectEvent,
  type UpdateEventRequest,
  type UpdateImageRequest,
  type UpdateImageResponse,
} from '@shotroom/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MemberGuard } from './accounts';
import { UUID, fromDay, parseBody, toDay } from './crm-common';
import { fail } from './http';
import { EVENT_SELECT, toEvent } from './projects';
import { recordActivity } from './activity';

type Assignment = { photographerId: string; role?: string | null };
type Tx = Parameters<Parameters<Db['$transaction']>[0]>[0];

export type EventChange =
  | { kind: 'saved'; event: ProjectEvent }
  | { kind: 'missing' }
  /** A photographer is not on this studio's team, or was taken off it. */
  | { kind: 'unknown-photographer' }
  /** A photographer is on another event on one of these days, and the save did not allow it. */
  | { kind: 'double-booked'; clashes: EventClash[] };

/**
 * True when every photographer is on the studio's team. Someone taken off the team may stay on an
 * event they were already on (`eventId`), but cannot be added to another.
 */
export async function canAssign(
  tx: Tx,
  companyId: string,
  list: Assignment[],
  eventId?: string,
): Promise<boolean> {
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

export const assignmentRows = (companyId: string, list: Assignment[]) =>
  list.map(({ photographerId, role }) => ({ photographerId, role: role ?? null, companyId }));

/**
 * The other live events these photographers are on that share a day with `event`, soonest first.
 * An event with no date clashes with nothing. `exceptEventId` is the event being changed.
 */
export async function findClashes(
  tx: Tx,
  companyId: string,
  event: { date: string | null; days: number },
  photographerIds: string[],
  exceptEventId?: string,
): Promise<EventClash[]> {
  const range = eventDays(event);
  if (!range || photographerIds.length === 0) return [];
  // An event that starts up to EVENT_MAX_DAYS - 1 days earlier may still run into this one.
  const earliest = new Date(`${range[0]}T00:00:00.000Z`);
  earliest.setUTCDate(earliest.getUTCDate() - (EVENT_MAX_DAYS - 1));
  const rows = await tx.eventPhotographer.findMany({
    where: {
      companyId,
      photographerId: { in: photographerIds },
      ...(exceptEventId ? { eventId: { not: exceptEventId } } : {}),
      event: {
        deletedAt: null,
        project: { deletedAt: null },
        date: { gte: earliest, lte: fromDay(range[1])! },
      },
    },
    select: {
      photographer: { select: { id: true, name: true } },
      event: {
        select: {
          id: true,
          name: true,
          date: true,
          days: true,
          project: { select: { id: true, name: true } },
        },
      },
    },
  });
  return rows
    .map(({ photographer, event: other }) => ({
      photographer,
      event: { id: other.id, name: other.name, date: toDay(other.date)!, days: other.days },
      project: other.project,
    }))
    .filter((clash) => eventsOverlap(event, clash.event))
    .sort(
      (a, b) =>
        a.event.date.localeCompare(b.event.date) ||
        a.photographer.name.localeCompare(b.photographer.name),
    );
}

/** The 409 body for a save that would double-book someone, in words for the studio. */
export function doubleBooking(clashes: EventClash[]): DoubleBookingResponse {
  const people = [...new Set(clashes.map((clash) => clash.photographer.name))];
  return {
    error: `${people.join(', ')} ${people.length === 1 ? 'is' : 'are'} already on another event that day. Add anyway, or change the date or the team.`,
    clashes,
  };
}

/** Where photos should go: another project, an event, or both. */
export interface ImagePlace {
  projectId?: string;
  /** Null takes the photos out of their event. Left out: moving clears it, otherwise unchanged. */
  eventId?: string | null;
}

export type ImagePlaceChange =
  | { kind: 'saved'; images: { id: string; projectId: string; eventId: string | null }[] }
  | { kind: 'missing-project' }
  | { kind: 'missing-event' }
  /** The event is not one of the project the photos are (or will be) in. */
  | { kind: 'event-elsewhere' }
  /** Some photos are in live share links of their current project, named here, so cannot leave it. */
  | { kind: 'shared'; links: string[] };

export interface EventRepo {
  /**
   * `missing`: the studio has no such project. The activity log gets an "event added" line in the
   * same transaction, naming `actorUserId`.
   */
  create(
    companyId: string,
    projectId: string,
    data: NewEvent,
    actorUserId?: string,
  ): Promise<EventChange>;
  update(companyId: string, eventId: string, change: EventEdit): Promise<EventChange>;
  /** Soft-deletes the event; its photos are no longer under any event. False when there is none. */
  remove(companyId: string, eventId: string): Promise<boolean>;
  /**
   * Moves photos of the studio (not deleted) to another project and/or under an event, in one
   * transaction: all of them or none. Ids the studio does not own are left out of `images`.
   */
  placeImages(companyId: string, imageIds: string[], place: ImagePlace): Promise<ImagePlaceChange>;
}

/** An event of the studio, in a project that still exists. */
const liveEvent = (companyId: string, eventId: string): Prisma.EventWhereInput => ({
  id: eventId,
  companyId,
  deletedAt: null,
  project: { deletedAt: null },
});

export function createPrismaEventRepo(prisma: Db): EventRepo {
  async function read(companyId: string, eventId: string): Promise<EventChange> {
    const row = await prisma.event.findFirst({
      where: liveEvent(companyId, eventId),
      select: EVENT_SELECT,
    });
    return row ? { kind: 'saved', event: toEvent(row) } : { kind: 'missing' };
  }

  return {
    async create(
      companyId,
      projectId,
      { photographers = [], date, allowDoubleBooking, ...fields },
      actorUserId,
    ) {
      const outcome = await prisma.$transaction(async (tx) => {
        const project = await tx.project.findFirst({
          where: { id: projectId, companyId, deletedAt: null },
          select: { id: true },
        });
        if (!project) return { kind: 'missing' as const };
        if (!(await canAssign(tx, companyId, photographers))) {
          return { kind: 'unknown-photographer' as const };
        }
        if (!allowDoubleBooking) {
          const clashes = await findClashes(
            tx,
            companyId,
            { date: date ?? null, days: fields.days ?? 1 },
            photographers.map((item) => item.photographerId),
          );
          if (clashes.length > 0) return { kind: 'double-booked' as const, clashes };
        }
        const event = await tx.event.create({
          data: {
            ...fields,
            date: fromDay(date),
            companyId,
            projectId,
            photographers: { create: assignmentRows(companyId, photographers) },
          },
          select: { id: true, name: true },
        });
        await recordActivity(tx, {
          kind: 'event.added',
          companyId,
          projectId,
          eventId: event.id,
          actor: actorUserId ? { userId: actorUserId } : null,
          payload: { name: event.name },
        });
        return { kind: 'created' as const, id: event.id };
      });
      return outcome.kind === 'created' ? read(companyId, outcome.id) : outcome;
    },

    async update(companyId, eventId, { photographers, date, allowDoubleBooking, ...fields }) {
      const outcome = await prisma
        .$transaction(async (tx): Promise<EventChange | 'saved'> => {
          const result = await tx.event.updateMany({
            where: liveEvent(companyId, eventId),
            data: { ...fields, date: fromDay(date) },
          });
          if (result.count === 0) return { kind: 'missing' };
          if (photographers) {
            if (!(await canAssign(tx, companyId, photographers, eventId))) {
              // Throwing rolls back the change above as well.
              throw new UnknownPhotographer();
            }
            await tx.eventPhotographer.deleteMany({ where: { eventId, companyId } });
            await tx.eventPhotographer.createMany({
              data: assignmentRows(companyId, photographers).map((row) => ({ ...row, eventId })),
            });
          }
          // Only a change of day, length or team can make a new clash.
          const moves = date !== undefined || fields.days !== undefined || photographers;
          if (moves && !allowDoubleBooking) {
            const saved = await tx.event.findFirstOrThrow({
              where: { id: eventId, companyId },
              select: {
                date: true,
                days: true,
                photographers: { select: { photographerId: true } },
              },
            });
            const clashes = await findClashes(
              tx,
              companyId,
              { date: toDay(saved.date), days: saved.days },
              saved.photographers.map((row) => row.photographerId),
              eventId,
            );
            if (clashes.length > 0) throw new DoubleBooked(clashes);
          }
          return 'saved';
        })
        .catch((error: unknown): EventChange => {
          if (error instanceof UnknownPhotographer) return { kind: 'unknown-photographer' };
          if (error instanceof DoubleBooked)
            return { kind: 'double-booked', clashes: error.clashes };
          throw error;
        });
      if (outcome !== 'saved') return outcome;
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

    async placeImages(companyId, imageIds, { projectId, eventId }) {
      return prisma.$transaction(async (tx): Promise<ImagePlaceChange> => {
        const photos = await tx.image.findMany({
          where: { id: { in: imageIds }, companyId, deletedAt: null },
          select: { id: true, projectId: true, eventId: true },
        });
        if (projectId) {
          const project = await tx.project.findFirst({
            where: { id: projectId, companyId, deletedAt: null },
            select: { id: true },
          });
          if (!project) return { kind: 'missing-project' };
        }
        if (eventId) {
          const event = await tx.event.findFirst({
            where: liveEvent(companyId, eventId),
            select: { projectId: true },
          });
          if (!event) return { kind: 'missing-event' };
          const homes = projectId ? [projectId] : photos.map((photo) => photo.projectId);
          if (homes.some((home) => home !== event.projectId)) return { kind: 'event-elsewhere' };
        }

        // A photo in a share link of its project stays: the link would show a photo of another job.
        // A link that was turned off can never show anything again, so it does not hold photos back.
        const leaving = projectId ? photos.filter((photo) => photo.projectId !== projectId) : [];
        if (leaving.length > 0) {
          const entries = await tx.shareLinkImage.findMany({
            where: {
              companyId,
              imageId: { in: leaving.map((photo) => photo.id) },
              shareLink: { revokedAt: null },
            },
            select: { imageId: true, shareLink: { select: { name: true, projectId: true } } },
          });
          const homeOf = new Map(leaving.map((photo) => [photo.id, photo.projectId]));
          const links = [
            ...new Set(
              entries
                .filter((entry) => entry.shareLink.projectId === homeOf.get(entry.imageId))
                .map((entry) => entry.shareLink.name),
            ),
          ].sort((a, b) => a.localeCompare(b));
          if (links.length > 0) return { kind: 'shared', links };
        }

        const placed = photos.map((photo) => {
          const moves = projectId !== undefined && photo.projectId !== projectId;
          return {
            id: photo.id,
            projectId: projectId ?? photo.projectId,
            // Its old event is in the old project, so a move clears it unless a new one is given.
            eventId: eventId !== undefined ? eventId : moves ? null : photo.eventId,
          };
        });
        // One statement per destination: the project and the event change together, so the
        // (eventId, projectId) key is never broken in between.
        const groups = new Map<string, string[]>();
        for (const photo of placed) {
          const key = `${photo.projectId}|${photo.eventId ?? ''}`;
          groups.set(key, [...(groups.get(key) ?? []), photo.id]);
        }
        for (const [key, ids] of groups) {
          const [target, event] = key.split('|');
          await tx.image.updateMany({
            where: { id: { in: ids }, companyId },
            data: { projectId: target!, eventId: event || null },
          });
        }
        return { kind: 'saved', images: placed };
      });
    },
  };
}

class UnknownPhotographer extends Error {}
/** Thrown inside a transaction to roll the change back. */
class DoubleBooked extends Error {
  constructor(readonly clashes: EventClash[]) {
    super('double-booked');
  }
}

export const UNKNOWN_PHOTOGRAPHER =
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
        ? await repo.create(member.companyId, id, data, member.userId)
        : ({ kind: 'missing' } as const);
      if (result.kind === 'missing') return fail(reply, 404, 'Project not found.');
      if (result.kind === 'unknown-photographer') return fail(reply, 400, UNKNOWN_PHOTOGRAPHER);
      if (result.kind === 'double-booked') {
        return reply.code(409).send(doubleBooking(result.clashes));
      }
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
      if (result.kind === 'double-booked') {
        return reply.code(409).send(doubleBooking(result.clashes));
      }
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
      if (!UUID.test(imageId)) return fail(reply, 404, 'Photo not found.');
      const result = await repo.placeImages(member.companyId, [imageId], body);
      if (result.kind !== 'saved') return refusePlace(reply, result);
      const [image] = result.images;
      if (!image) return fail(reply, 404, 'Photo not found.');
      return { image };
    },
  );

  // Several photos at once, all or none. A POST, so the list of ids travels in the body.
  app.post<{ Body: MoveImagesRequest }>(
    '/images/move',
    async (request, reply): Promise<MoveImagesResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const parsed = moveImagesRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return fail(reply, 400, `Choose between 1 and ${MOVE_IMAGES_MAX} photos and a project.`);
      }
      const { imageIds, projectId, eventId } = parsed.data;
      const result = await repo.placeImages(member.companyId, [...new Set(imageIds)], {
        projectId,
        ...(eventId !== undefined ? { eventId } : {}),
      });
      if (result.kind !== 'saved') return refusePlace(reply, result);
      return { moved: result.images.length };
    },
  );
}

/** ["Family", "Haldi", "Wedding"] becomes '"Family", "Haldi" and "Wedding"', for a sentence. */
function quoted(names: string[]): string {
  const list = names.map((name) => `"${name}"`);
  return list.length <= 1 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
}

function refusePlace(reply: FastifyReply, result: Exclude<ImagePlaceChange, { kind: 'saved' }>) {
  switch (result.kind) {
    case 'missing-project':
      return fail(reply, 404, 'Project not found.');
    case 'missing-event':
      return fail(reply, 400, 'Event not found.');
    case 'event-elsewhere':
      return fail(
        reply,
        400,
        'That event belongs to another project. Move the photos there first.',
      );
    case 'shared':
      return reply.code(409).send({
        error: `These photos are in the share link${result.links.length > 1 ? 's' : ''} ${quoted(result.links)} of their project, so they cannot move. Turn the link${result.links.length > 1 ? 's' : ''} off and make a new one, or leave the photos where they are.`,
        links: result.links,
      });
  }
}
