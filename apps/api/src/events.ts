// Events: the parts of a project, each over one or more days (the haldi, the ceremony, the
// reception), and who shoots them. Photos move between projects and are put under an event of
// their project here. Any member of the studio can change them; every edit sends the version it
// read, and cancelling goes through the state helper.
import type { Db, Prisma } from '@shotroom/db';
import {
  MOVE_IMAGES_MAX,
  createEventRequestSchema,
  eventsOverlap,
  moveImagesRequestSchema,
  updateEventRequestSchema,
  updateImageRequestSchema,
  type CreateEventRequest,
  type DoubleBookingResponse,
  type EventClash,
  type EventEdit,
  type EventResponse,
  type EventRole,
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
import { recordActivity, type Tx } from './activity';
import { UUID, changedBy, fromDay, madeBy, parseBody, toDay, type Actor } from './crm-common';
import { fail } from './http';
import { EVENT_SELECT, sendChange, toEvent, type VersionedChange } from './projects';
import { refreshRetention } from './retention';
import { IllegalMove, moveEvent } from './state';

type Assignment = { photographerId: string; role?: EventRole | null };

export type EventChange =
  | VersionedChange<ProjectEvent>
  /** A photographer is not on this studio's team, or was taken off it. */
  | { kind: 'unknown-photographer' }
  /** A photographer is on another event on one of these days, and the save did not acknowledge it. */
  | { kind: 'double-booked'; clashes: EventClash[] };

/**
 * True when every photographer is on the studio's team. Someone taken off the team may stay on an
 * event they were already on (`eventId`), but cannot be added to another. Team changes are never
 * refused because of the event's date: a past event's team can be put right.
 */
export async function canAssign(
  tx: Pick<Tx, 'photographer'>,
  companyId: string,
  list: Assignment[],
  eventId?: string,
): Promise<boolean> {
  if (list.length === 0) return true;
  const found = await tx.photographer.count({
    where: {
      id: { in: list.map((item) => item.photographerId) },
      companyId,
      deletedAt: null,
      OR: [{ active: true }, ...(eventId ? [{ events: { some: { eventId } } }] : [])],
    },
  });
  return found === list.length;
}

export const assignmentRows = (companyId: string, list: Assignment[]) =>
  list.map(({ photographerId, role }) => ({ photographerId, role: role ?? null, companyId }));

/**
 * The other scheduled, live events these photographers are on that share a day with `event`
 * (both ends counted), soonest first. An undated event clashes with nothing, and so does a
 * cancelled one. `exceptEventId` is the event being changed.
 */
export async function findClashes(
  tx: Pick<Tx, 'eventPhotographer'>,
  companyId: string,
  event: { dateFrom: string | null; dateTo: string | null },
  photographerIds: string[],
  exceptEventId?: string,
): Promise<EventClash[]> {
  if (!event.dateFrom || photographerIds.length === 0) return [];
  const first = event.dateFrom;
  const last = event.dateTo ?? event.dateFrom;
  const rows = await tx.eventPhotographer.findMany({
    where: {
      companyId,
      photographerId: { in: photographerIds },
      ...(exceptEventId ? { eventId: { not: exceptEventId } } : {}),
      event: {
        deletedAt: null,
        status: 'SCHEDULED',
        project: { deletedAt: null },
        dateFrom: { lte: fromDay(last)! },
        dateTo: { gte: fromDay(first)! },
      },
    },
    select: {
      photographer: { select: { id: true, name: true } },
      event: {
        select: {
          id: true,
          name: true,
          dateFrom: true,
          dateTo: true,
          project: { select: { id: true, name: true } },
        },
      },
    },
  });
  return rows
    .map(({ photographer, event: other }) => ({
      photographer,
      event: {
        id: other.id,
        name: other.name,
        dateFrom: toDay(other.dateFrom)!,
        dateTo: toDay(other.dateTo)!,
      },
      project: other.project,
    }))
    .filter((clash) => eventsOverlap({ dateFrom: first, dateTo: last }, clash.event))
    .sort(
      (a, b) =>
        a.event.dateFrom.localeCompare(b.event.dateFrom) ||
        a.photographer.name.localeCompare(b.photographer.name),
    );
}

/** The 409 body for a save that would double-book someone, in words for the studio. */
export function doubleBooking(clashes: EventClash[]): DoubleBookingResponse {
  const people = [...new Set(clashes.map((clash) => clash.photographer.name))];
  return {
    error: `${people.join(', ')} ${people.length === 1 ? 'is' : 'are'} already on another event those days. Add anyway, or change the dates or the team.`,
    clashes,
  };
}

/** Writes the "clash accepted" line when a save kept a double booking. */
async function recordAcceptedClash(
  tx: Tx,
  companyId: string,
  event: { id: string; name: string; projectId: string },
  clashes: EventClash[],
  actor: Actor,
) {
  if (clashes.length === 0) return;
  await recordActivity(tx, {
    kind: 'clash.accepted',
    companyId,
    projectId: event.projectId,
    eventId: event.id,
    actor: { userId: actor.userId },
    payload: {
      eventName: event.name,
      people: [...new Set(clashes.map((clash) => clash.photographer.name))],
    },
  });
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
   * same transaction (and "clash accepted" when a double booking was kept).
   */
  create(companyId: string, projectId: string, data: NewEvent, actor: Actor): Promise<EventChange>;
  update(companyId: string, eventId: string, change: EventEdit, actor: Actor): Promise<EventChange>;
  /**
   * Soft-deletes the event if `version` is still its version; its photos are no longer under any
   * event.
   */
  remove(companyId: string, eventId: string, version: number): Promise<VersionedChange<null>>;
  /**
   * Moves photos of the studio (not deleted) to another project and/or under an event, in one
   * transaction: all of them or none. Ids the studio does not own are left out of `images`.
   */
  placeImages(
    companyId: string,
    imageIds: string[],
    place: ImagePlace,
    actor?: Actor,
  ): Promise<ImagePlaceChange>;
}

/** An event of the studio, in a project that still exists. */
const liveEvent = (companyId: string, eventId: string): Prisma.EventWhereInput => ({
  id: eventId,
  companyId,
  deletedAt: null,
  project: { deletedAt: null },
});

export function createPrismaEventRepo(prisma: Db): EventRepo {
  async function read(
    companyId: string,
    eventId: string,
  ): Promise<{ kind: 'saved'; row: ProjectEvent } | { kind: 'missing' }> {
    const row = await prisma.event.findFirst({
      where: liveEvent(companyId, eventId),
      select: EVENT_SELECT,
    });
    return row ? { kind: 'saved', row: toEvent(row) } : { kind: 'missing' };
  }

  async function staleOrMissing(companyId: string, eventId: string): Promise<EventChange> {
    const current = await read(companyId, eventId);
    return current.kind === 'saved' ? { kind: 'stale', current: current.row } : current;
  }

  return {
    async create(companyId, projectId, { photographers = [], acknowledgeClash, ...fields }, actor) {
      const outcome = await prisma.$transaction(async (tx) => {
        const project = await tx.project.findFirst({
          where: { id: projectId, companyId, deletedAt: null },
          select: { id: true },
        });
        if (!project) return { kind: 'missing' as const };
        if (!(await canAssign(tx, companyId, photographers))) {
          return { kind: 'unknown-photographer' as const };
        }
        const clashes = await findClashes(
          tx,
          companyId,
          { dateFrom: fields.dateFrom ?? null, dateTo: fields.dateTo ?? null },
          photographers.map((item) => item.photographerId),
        );
        if (clashes.length > 0 && !acknowledgeClash) {
          return { kind: 'double-booked' as const, clashes };
        }
        const event = await tx.event.create({
          data: {
            ...fields,
            dateFrom: fromDay(fields.dateFrom),
            dateTo: fromDay(fields.dateTo),
            companyId,
            projectId,
            ...madeBy(actor.memberId),
            photographers: { create: assignmentRows(companyId, photographers) },
          },
          select: { id: true, name: true, projectId: true },
        });
        await recordActivity(tx, {
          kind: 'event.added',
          companyId,
          projectId,
          eventId: event.id,
          actor: { userId: actor.userId },
          payload: { name: event.name },
        });
        await recordAcceptedClash(tx, companyId, event, clashes, actor);
        await refreshRetention(tx, companyId, projectId);
        return { kind: 'created' as const, id: event.id };
      });
      return outcome.kind === 'created' ? read(companyId, outcome.id) : outcome;
    },

    async update(
      companyId,
      eventId,
      { photographers, acknowledgeClash, version, status, ...fields },
      actor,
    ) {
      const outcome = await prisma
        .$transaction(async (tx): Promise<EventChange | 'saved' | 'stale'> => {
          const current = await tx.event.findFirst({
            where: liveEvent(companyId, eventId),
            select: { status: true, version: true, name: true, projectId: true },
          });
          if (!current) return { kind: 'missing' };
          if (current.version !== version) return 'stale';
          const nextStatus = status ? moveEvent(current.status, status) : undefined;
          const result = await tx.event.updateMany({
            where: { ...liveEvent(companyId, eventId), version },
            data: {
              ...fields,
              ...(nextStatus ? { status: nextStatus } : {}),
              dateFrom: fromDay(fields.dateFrom),
              dateTo: fromDay(fields.dateTo),
              version: { increment: 1 },
              ...changedBy(actor.memberId),
            },
          });
          if (result.count === 0) return 'stale';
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
          const saved = await tx.event.findFirstOrThrow({
            where: { id: eventId, companyId },
            select: {
              name: true,
              projectId: true,
              status: true,
              dateFrom: true,
              dateTo: true,
              photographers: { select: { photographerId: true } },
            },
          });
          // Only a change of days or team can make a new clash; a cancelled event has none.
          const dayChange = fields.dateFrom !== undefined || fields.dateTo !== undefined;
          let clashes: EventClash[] = [];
          if ((dayChange || photographers) && saved.status === 'SCHEDULED') {
            clashes = await findClashes(
              tx,
              companyId,
              { dateFrom: toDay(saved.dateFrom), dateTo: toDay(saved.dateTo) },
              saved.photographers.map((row) => row.photographerId),
              eventId,
            );
            if (clashes.length > 0 && !acknowledgeClash) throw new DoubleBooked(clashes);
          }
          const { name: _, dateFrom: __, dateTo: ___, ...details } = fields;
          const changes = [
            ...(Object.values(details).some((value) => value !== undefined) ||
            fields.name !== undefined
              ? (['details'] as const)
              : []),
            ...(dayChange ? (['days'] as const) : []),
            ...(photographers ? (['team'] as const) : []),
            ...(nextStatus === 'CANCELLED' && current.status !== 'CANCELLED'
              ? (['cancelled'] as const)
              : []),
          ];
          if (changes.length > 0) {
            await recordActivity(tx, {
              kind: 'event.changed',
              companyId,
              projectId: saved.projectId,
              eventId,
              actor: { userId: actor.userId },
              payload: { name: saved.name, changes },
            });
          }
          await recordAcceptedClash(
            tx,
            companyId,
            { id: eventId, name: saved.name, projectId: saved.projectId },
            clashes,
            actor,
          );
          if (dayChange || nextStatus) await refreshRetention(tx, companyId, saved.projectId);
          return 'saved';
        })
        .catch((error: unknown): EventChange => {
          if (error instanceof UnknownPhotographer) return { kind: 'unknown-photographer' };
          if (error instanceof DoubleBooked)
            return { kind: 'double-booked', clashes: error.clashes };
          if (error instanceof IllegalMove) return { kind: 'illegal', error };
          throw error;
        });
      if (outcome === 'stale') return staleOrMissing(companyId, eventId);
      if (outcome !== 'saved') return outcome;
      return read(companyId, eventId);
    },

    async remove(companyId, eventId, version) {
      const outcome = await prisma.$transaction(async (tx) => {
        const current = await tx.event.findFirst({
          where: liveEvent(companyId, eventId),
          select: { version: true, projectId: true },
        });
        if (!current) return 'missing' as const;
        const result = await tx.event.updateMany({
          where: { ...liveEvent(companyId, eventId), version },
          data: { deletedAt: new Date() },
        });
        if (result.count === 0) return 'stale' as const;
        await tx.image.updateMany({ where: { eventId, companyId }, data: { eventId: null } });
        await refreshRetention(tx, companyId, current.projectId);
        return 'deleted' as const;
      });
      if (outcome === 'deleted') return { kind: 'saved', row: null };
      if (outcome === 'missing') return { kind: 'missing' };
      const current = await read(companyId, eventId);
      return current.kind === 'saved' ? { kind: 'stale', current: null } : { kind: 'missing' };
    },

    async placeImages(companyId, imageIds, { projectId, eventId }, actor) {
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
          // One line per destination, for the photos that really changed place.
          const changed = ids.filter((id) => {
            const before = photos.find((photo) => photo.id === id);
            return before && (before.projectId !== target || (before.eventId ?? '') !== event);
          });
          if (changed.length > 0) {
            await tx.activityEvent.create({
              data: {
                kind: 'photos.moved',
                companyId,
                projectId: target!,
                eventId: event || null,
                actorUserId: actor?.userId ?? null,
                count: changed.length,
                payload: {},
              },
              select: { id: true },
            });
          }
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
        ? await repo.create(member.companyId, id, data, member)
        : ({ kind: 'missing' } as const);
      if (result.kind === 'missing') return fail(reply, 404, 'Project not found.');
      if (result.kind === 'unknown-photographer') return fail(reply, 400, UNKNOWN_PHOTOGRAPHER);
      if (result.kind === 'double-booked') {
        return reply.code(409).send(doubleBooking(result.clashes));
      }
      if (result.kind !== 'saved') return fail(reply, 409, 'The event could not be added.');
      return reply.code(201).send({ event: result.row });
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
        ? await repo.update(member.companyId, id, change, member)
        : ({ kind: 'missing' } as const);
      if (result.kind === 'unknown-photographer') return fail(reply, 400, UNKNOWN_PHOTOGRAPHER);
      if (result.kind === 'double-booked') {
        return reply.code(409).send(doubleBooking(result.clashes));
      }
      return sendChange(reply, result, 'Event not found.', (event) => ({ event }));
    },
  );

  // ?version=<the version read>
  app.delete<{ Params: { id: string }; Querystring: { version?: string } }>(
    '/events/:id',
    async (request, reply) => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const version = Number(request.query.version);
      if (!Number.isInteger(version) || version < 1) {
        return fail(reply, 400, 'Send the version of the event you read, as ?version=.');
      }
      const { id } = request.params;
      const result = UUID.test(id)
        ? await repo.remove(member.companyId, id, version)
        : ({ kind: 'missing' } as const);
      if (result.kind === 'missing') return fail(reply, 404, 'Event not found.');
      if (result.kind === 'stale') {
        return fail(reply, 409, 'This changed while you were editing. Reload to see the latest.');
      }
      return reply.code(204).send();
    },
  );

  app.patch<{ Params: { imageId: string }; Body: UpdateImageRequest }>(
    '/images/:imageId',
    async (request, reply): Promise<UpdateImageResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const body = parseBody(updateImageRequestSchema, request.body, reply);
      if (!body) return reply;
      const { imageId } = request.params;
      if (!UUID.test(imageId)) return fail(reply, 404, 'Photo not found.');
      const result = await repo.placeImages(member.companyId, [imageId], body, member);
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
      const result = await repo.placeImages(
        member.companyId,
        [...new Set(imageIds)],
        { projectId, ...(eventId !== undefined ? { eventId } : {}) },
        member,
      );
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
