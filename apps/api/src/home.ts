// GET /home: what needs the studio's attention today, in one request. Tomorrow's events with their
// team and clashes, payments due (none until payments exist), the next two weeks, the work waiting
// and the newest activity. Every list is the studio's own, and holds at most HOME_SECTION_LIMIT.
import type { Db, Prisma } from '@shotroom/db';
import {
  EVENT_MAX_DAYS,
  HOME_FOLLOW_UP_DAYS,
  HOME_LINK_EXPIRY_DAYS,
  HOME_SECTION_LIMIT,
  HOME_UPCOMING_DAYS,
  eventDays,
  eventsOverlap,
  homeQuerySchema,
  type HomeEvent,
  type HomeResponse,
  type HomeWaitingItem,
} from '@shotroom/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MemberGuard } from './accounts';
import { ACTIVITY_SELECT, toActivityItem } from './activity';
import { fromDay, toDay } from './crm-common';
import { fail } from './http';

export interface HomeRepo {
  /** The studio's Home for the calendar day `today` ("2027-02-14"), at the moment `now`. */
  home(companyId: string, today: string, now: Date): Promise<HomeResponse>;
}

/** "2027-02-14" moved by a number of days. */
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The day the request asked for, if it is within one day of the server's; else undefined. */
export function homeDay(asked: string | undefined, now: Date): string | undefined {
  const server = now.toISOString().slice(0, 10);
  if (asked === undefined) return server;
  return asked >= addDays(server, -1) && asked <= addDays(server, 1) ? asked : undefined;
}

/** An event with a date, as Home reads it before clashes are added. */
export type DatedEvent = Omit<HomeEvent, 'clashes'>;

/**
 * Splits events into tomorrow's (any of its days is tomorrow) and those coming up: running on any
 * day from today to HOME_UPCOMING_DAYS ahead, and not already under tomorrow. Both soonest first.
 */
export function splitEvents<T extends DatedEvent>(events: T[], today: string) {
  const tomorrow = addDays(today, 1);
  const last = addDays(today, HOME_UPCOMING_DAYS);
  const window = { date: tomorrow, days: 1 };
  const soonest = (a: T, b: T) =>
    a.date.localeCompare(b.date) ||
    (a.startTime ?? '99:99').localeCompare(b.startTime ?? '99:99') ||
    a.name.localeCompare(b.name);
  const isTomorrow = (event: T) => eventsOverlap(event, window);
  const isUpcoming = (event: T) => {
    const days = eventDays(event);
    return days !== null && days[1] >= today && days[0] <= last && !isTomorrow(event);
  };
  return {
    tomorrow: events.filter(isTomorrow).sort(soonest),
    upcoming: events.filter(isUpcoming).sort(soonest),
  };
}

/** Whether the event's last day is before `today`. */
export function isOver(event: { date: string; days: number }, today: string): boolean {
  return addDays(event.date, event.days - 1) < today;
}

/**
 * The work waiting, most pressing first: links about to end (soonest first), then enquiries
 * waiting longest for a reply, then events over without photos (latest first).
 */
export function orderWaiting(
  links: HomeWaitingItem[],
  enquiries: HomeWaitingItem[],
  events: HomeWaitingItem[],
): HomeWaitingItem[] {
  return [...links, ...enquiries, ...events].slice(0, HOME_SECTION_LIMIT);
}

const place = { select: { id: true, name: true } } as const;

const EVENT_SELECT = {
  id: true,
  name: true,
  date: true,
  days: true,
  startTime: true,
  location: true,
  project: place,
  photographers: {
    select: { role: true, photographer: place },
    orderBy: { photographer: { name: 'asc' } },
  },
} satisfies Prisma.EventSelect;

const OPEN_ENQUIRY = ['NEW', 'CONTACTED', 'QUOTED'] as const;

export function createPrismaHomeRepo(prisma: Db): HomeRepo {
  return {
    async home(companyId, today, now) {
      const live = { deletedAt: null, project: { deletedAt: null } } as const;
      const lastUpcoming = addDays(today, HOME_UPCOMING_DAYS);
      // An event that started up to EVENT_MAX_DAYS - 1 days ago may still be running today.
      const earliest = addDays(today, -(EVENT_MAX_DAYS - 1));
      const followUpBefore = new Date(now.getTime() - HOME_FOLLOW_UP_DAYS * 86_400_000);
      const linksUntil = new Date(now.getTime() + HOME_LINK_EXPIRY_DAYS * 86_400_000);
      const noPhotos = { images: { none: { deletedAt: null } } } as const;
      // Over for certain: even an event of EVENT_MAX_DAYS that started then has ended by today.
      const surelyOver = fromDay(addDays(today, -EVENT_MAX_DAYS))!;

      const enquiryWhere = {
        companyId,
        deletedAt: null,
        status: { in: [...OPEN_ENQUIRY] },
        updatedAt: { lt: followUpBefore },
      } satisfies Prisma.EnquiryWhereInput;
      const linkWhere = {
        companyId,
        revokedAt: null,
        expiresAt: { gt: now, lte: linksUntil },
        project: { deletedAt: null },
      } satisfies Prisma.ShareLinkWhereInput;
      const oldEventWhere = {
        companyId,
        ...live,
        ...noPhotos,
        date: { lte: surelyOver },
      } satisfies Prisma.EventWhereInput;

      const [
        near,
        recentWithoutPhotos,
        oldWithoutPhotos,
        oldWithoutPhotosCount,
        enquiries,
        enquiryCount,
        links,
        linkCount,
        activityRows,
        activityCount,
      ] = await Promise.all([
        prisma.event.findMany({
          where: {
            companyId,
            ...live,
            date: { gte: fromDay(earliest)!, lte: fromDay(lastUpcoming)! },
          },
          select: EVENT_SELECT,
        }),
        // Started in the last EVENT_MAX_DAYS days: whether it is over depends on its length.
        prisma.event.findMany({
          where: {
            companyId,
            ...live,
            ...noPhotos,
            date: { gt: surelyOver, lt: fromDay(today)! },
          },
          select: { id: true, name: true, date: true, days: true, project: place },
          orderBy: [{ date: 'desc' }, { name: 'asc' }],
        }),
        prisma.event.findMany({
          where: oldEventWhere,
          select: { id: true, name: true, date: true, days: true, project: place },
          orderBy: [{ date: 'desc' }, { name: 'asc' }],
          take: HOME_SECTION_LIMIT,
        }),
        prisma.event.count({ where: oldEventWhere }),
        prisma.enquiry.findMany({
          where: enquiryWhere,
          select: { id: true, name: true, status: true, updatedAt: true },
          orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
          take: HOME_SECTION_LIMIT,
        }),
        prisma.enquiry.count({ where: enquiryWhere }),
        prisma.shareLink.findMany({
          where: linkWhere,
          select: { id: true, name: true, expiresAt: true, project: place },
          orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
          take: HOME_SECTION_LIMIT,
        }),
        prisma.shareLink.count({ where: linkWhere }),
        prisma.activityEvent.findMany({
          where: { companyId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: HOME_SECTION_LIMIT,
          select: ACTIVITY_SELECT,
        }),
        prisma.activityEvent.count({ where: { companyId } }),
      ]);

      const dated: DatedEvent[] = near.map((event) => ({
        id: event.id,
        name: event.name,
        date: toDay(event.date)!,
        days: event.days,
        startTime: event.startTime,
        location: event.location,
        project: event.project,
        photographers: event.photographers.map(({ role, photographer }) => ({
          ...photographer,
          role,
        })),
      }));
      const { tomorrow, upcoming } = splitEvents(dated, today);
      const shown = [
        ...tomorrow.slice(0, HOME_SECTION_LIMIT),
        ...upcoming.slice(0, HOME_SECTION_LIMIT),
      ];
      const withClashes = await addClashes(prisma, companyId, shown);

      const recentOver = recentWithoutPhotos
        .map((event) => ({ ...event, date: toDay(event.date)! }))
        .filter((event) => isOver(event, today));
      const eventItems: HomeWaitingItem[] = [
        ...recentOver,
        ...oldWithoutPhotos.map((event) => ({ ...event, date: toDay(event.date)! })),
      ]
        .slice(0, HOME_SECTION_LIMIT)
        .map(({ project, ...event }) => ({ kind: 'event-without-photos', event, project }));
      const enquiryItems: HomeWaitingItem[] = enquiries.map((enquiry) => ({
        kind: 'enquiry-follow-up',
        enquiry: {
          id: enquiry.id,
          name: enquiry.name,
          status: enquiry.status as (typeof OPEN_ENQUIRY)[number],
          updatedAt: enquiry.updatedAt.toISOString(),
        },
      }));
      const linkItems: HomeWaitingItem[] = links.map(({ project, expiresAt, ...link }) => ({
        kind: 'link-expiring',
        link: { ...link, expiresAt: expiresAt!.toISOString() },
        project,
      }));

      return {
        today,
        tomorrow: {
          count: tomorrow.length,
          items: withClashes.slice(0, Math.min(tomorrow.length, HOME_SECTION_LIMIT)),
        },
        payments: { available: false, count: 0, items: [] },
        upcoming: {
          count: upcoming.length,
          items: withClashes.slice(Math.min(tomorrow.length, HOME_SECTION_LIMIT)),
        },
        waiting: {
          count: recentOver.length + oldWithoutPhotosCount + enquiryCount + linkCount,
          items: orderWaiting(linkItems, enquiryItems, eventItems),
        },
        activity: {
          count: activityCount,
          items: activityRows.map(toActivityItem).filter((item) => item !== null),
        },
      };
    },
  };
}

/**
 * For each event shown, the other live events of the studio its photographers are on the same
 * day. One query for all of them: every booking of those people that could overlap any shown day.
 */
async function addClashes(
  prisma: Db,
  companyId: string,
  events: DatedEvent[],
): Promise<HomeEvent[]> {
  const people = [...new Set(events.flatMap((event) => event.photographers.map((p) => p.id)))];
  if (people.length === 0) return events.map((event) => ({ ...event, clashes: [] }));
  const ranges = events.map((event) => eventDays(event)!);
  const first = ranges.reduce((min, [start]) => (start < min ? start : min), ranges[0]![0]);
  const last = ranges.reduce((max, [, end]) => (end > max ? end : max), ranges[0]![1]);
  const bookings = await prisma.eventPhotographer.findMany({
    where: {
      companyId,
      photographerId: { in: people },
      event: {
        deletedAt: null,
        project: { deletedAt: null },
        date: { gte: fromDay(addDays(first, -(EVENT_MAX_DAYS - 1)))!, lte: fromDay(last)! },
      },
    },
    select: {
      photographer: place,
      event: { select: { id: true, name: true, date: true, days: true, project: place } },
    },
  });
  return events.map((event) => {
    const crew = new Set(event.photographers.map((person) => person.id));
    const clashes = bookings
      .filter(
        ({ photographer, event: other }) =>
          other.id !== event.id &&
          crew.has(photographer.id) &&
          eventsOverlap(event, { date: toDay(other.date), days: other.days }),
      )
      .map(({ photographer, event: other }) => ({
        photographer,
        event: { id: other.id, name: other.name },
        project: other.project,
      }))
      .sort(
        (a, b) =>
          a.photographer.name.localeCompare(b.photographer.name) ||
          a.event.name.localeCompare(b.event.name),
      );
    return { ...event, clashes };
  });
}

export function registerHomeRoutes(app: FastifyInstance, repo: HomeRepo, guard: MemberGuard) {
  // ?today=2027-02-14 (optional): the studio's own calendar day.
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/home',
    async (request, reply): Promise<HomeResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const query = homeQuerySchema.safeParse(request.query);
      const now = new Date();
      const today = query.success ? homeDay(query.data.today, now) : undefined;
      if (!today) {
        return fail(reply, 400, 'Send today as a date such as 2027-02-14, within a day of now.');
      }
      return repo.home(member.companyId, today, now);
    },
  );
}
