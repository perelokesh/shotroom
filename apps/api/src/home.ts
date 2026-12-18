// GET /home: what needs the studio's attention today, in one request. Tomorrow's events with their
// team and clashes, payments due (none until payments exist), the next two weeks, the work waiting
// and the newest activity. Every list is the studio's own, and holds at most HOME_SECTION_LIMIT.
import type { Db, Prisma } from '@shotroom/db';
import {
  HOME_FOLLOW_UP_DAYS,
  HOME_LINK_EXPIRY_DAYS,
  HOME_SECTION_LIMIT,
  HOME_UPCOMING_DAYS,
  SETUP_STEPS,
  addCalendarDays,
  eventsOverlap,
  homeQuerySchema,
  istToday,
  type HomeEvent,
  type HomeResponse,
  type HomeSetup,
  type HomeWaitingItem,
} from '@shotroom/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MemberGuard } from './accounts';
import { ACTIVITY_SELECT, toActivityItem } from './activity';
import { fromDay, toDay } from './crm-common';
import { fail } from './http';

export interface HomeRepo {
  /** The studio's Home for the IST calendar day `today` ("2027-02-14"), at the moment `now`. */
  home(companyId: string, today: string, now: Date): Promise<HomeResponse>;
}

/** "2027-02-14" moved by a number of days. */
export const addDays = addCalendarDays;

/**
 * The day to show: the one asked for if it is within one day of today in India, else undefined.
 * Nothing asked: today in India.
 */
export function homeDay(asked: string | undefined, now: Date): string | undefined {
  const today = istToday(now);
  if (asked === undefined) return today;
  return asked >= addDays(today, -1) && asked <= addDays(today, 1) ? asked : undefined;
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
  const soonest = (a: T, b: T) =>
    a.dateFrom.localeCompare(b.dateFrom) ||
    (a.startTime ?? '99:99').localeCompare(b.startTime ?? '99:99') ||
    a.name.localeCompare(b.name);
  const isTomorrow = (event: T) => eventsOverlap(event, { dateFrom: tomorrow, dateTo: tomorrow });
  const isUpcoming = (event: T) =>
    event.dateTo >= today && event.dateFrom <= last && !isTomorrow(event);
  return {
    tomorrow: events.filter(isTomorrow).sort(soonest),
    upcoming: events.filter(isUpcoming).sort(soonest),
  };
}

/** Whether the event's last day is before `today`. */
export function isOver(event: { dateTo: string }, today: string): boolean {
  return event.dateTo < today;
}

/**
 * The work waiting, most pressing first: deliveries past due, links about to end (soonest first),
 * enquiries waiting longest for a reply, then events over without photos (latest first).
 */
export function orderWaiting(...groups: HomeWaitingItem[][]): HomeWaitingItem[] {
  return groups.flat().slice(0, HOME_SECTION_LIMIT);
}

const place = { select: { id: true, name: true } } as const;

const EVENT_SELECT = {
  id: true,
  name: true,
  dateFrom: true,
  dateTo: true,
  startTime: true,
  venue: true,
  project: place,
  photographers: {
    select: { role: true, photographer: place },
    orderBy: { photographer: { name: 'asc' } },
  },
} satisfies Prisma.EventSelect;

const OPEN_ENQUIRY = ['NEW', 'TALKING'] as const;

export function createPrismaHomeRepo(prisma: Db): HomeRepo {
  return {
    async home(companyId, today, now) {
      const live = { deletedAt: null, status: 'SCHEDULED', project: { deletedAt: null } } as const;
      const day = (value: string) => fromDay(value)!;
      const lastUpcoming = addDays(today, HOME_UPCOMING_DAYS);
      const followUpBefore = new Date(now.getTime() - HOME_FOLLOW_UP_DAYS * 86_400_000);
      const linksUntil = new Date(now.getTime() + HOME_LINK_EXPIRY_DAYS * 86_400_000);

      const enquiryWhere = {
        companyId,
        deletedAt: null,
        status: { in: [...OPEN_ENQUIRY] },
        OR: [
          { followUpAt: { lte: day(today) } },
          { followUpAt: null, updatedAt: { lt: followUpBefore } },
        ],
      } satisfies Prisma.EnquiryWhereInput;
      const linkWhere = {
        companyId,
        revokedAt: null,
        expiresAt: { gt: now, lte: linksUntil },
        project: { deletedAt: null },
      } satisfies Prisma.ShareLinkWhereInput;
      const overWhere = {
        companyId,
        ...live,
        images: { none: { deletedAt: null } },
        dateTo: { lt: day(today) },
      } satisfies Prisma.EventWhereInput;
      const dueWhere = {
        companyId,
        deletedAt: null,
        status: 'CONFIRMED',
        deliveryStatus: { not: 'DELIVERED' },
        deliveryDueDate: { lt: day(today) },
      } satisfies Prisma.ProjectWhereInput;

      const [
        near,
        over,
        overCount,
        enquiries,
        enquiryCount,
        links,
        linkCount,
        due,
        dueCount,
        activityRows,
        activityCount,
        setup,
      ] = await Promise.all([
        prisma.event.findMany({
          where: {
            companyId,
            ...live,
            dateTo: { gte: day(today) },
            dateFrom: { lte: day(lastUpcoming) },
          },
          select: EVENT_SELECT,
        }),
        prisma.event.findMany({
          where: overWhere,
          select: { id: true, name: true, dateFrom: true, dateTo: true, project: place },
          orderBy: [{ dateTo: 'desc' }, { name: 'asc' }],
          take: HOME_SECTION_LIMIT,
        }),
        prisma.event.count({ where: overWhere }),
        prisma.enquiry.findMany({
          where: enquiryWhere,
          select: { id: true, name: true, status: true, followUpAt: true, updatedAt: true },
          orderBy: [
            { followUpAt: { sort: 'asc', nulls: 'last' } },
            { updatedAt: 'asc' },
            { id: 'asc' },
          ],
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
        prisma.project.findMany({
          where: dueWhere,
          select: { id: true, name: true, deliveryDueDate: true, deliveryStatus: true },
          orderBy: [{ deliveryDueDate: 'asc' }, { id: 'asc' }],
          take: HOME_SECTION_LIMIT,
        }),
        prisma.project.count({ where: dueWhere }),
        prisma.activityEvent.findMany({
          where: { companyId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: HOME_SECTION_LIMIT,
          select: ACTIVITY_SELECT,
        }),
        prisma.activityEvent.count({ where: { companyId } }),
        setupOf(prisma, companyId),
      ]);

      const dated: DatedEvent[] = near.map((event) => ({
        id: event.id,
        name: event.name,
        dateFrom: toDay(event.dateFrom)!,
        dateTo: toDay(event.dateTo)!,
        startTime: event.startTime,
        venue: event.venue,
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

      const dueItems: HomeWaitingItem[] = due.map((project) => ({
        kind: 'delivery-due',
        project: {
          id: project.id,
          name: project.name,
          deliveryDueDate: toDay(project.deliveryDueDate)!,
          deliveryStatus: project.deliveryStatus as 'AWAITING_EVENT' | 'PHOTOS_IN' | 'GALLERY_SENT',
        },
      }));
      const eventItems: HomeWaitingItem[] = over.map(({ project, dateFrom, dateTo, ...event }) => ({
        kind: 'event-without-photos',
        event: { ...event, dateFrom: toDay(dateFrom)!, dateTo: toDay(dateTo)! },
        project,
      }));
      const enquiryItems: HomeWaitingItem[] = enquiries.map((enquiry) => ({
        kind: 'enquiry-follow-up',
        enquiry: {
          id: enquiry.id,
          name: enquiry.name,
          status: enquiry.status as (typeof OPEN_ENQUIRY)[number],
          followUpAt: toDay(enquiry.followUpAt),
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
          count: dueCount + linkCount + enquiryCount + overCount,
          items: orderWaiting(dueItems, linkItems, enquiryItems, eventItems),
        },
        setup,
        activity: {
          count: activityCount,
          items: activityRows.map(toActivityItem).filter((item) => item !== null),
        },
      };
    },
  };
}

/** Which of the first five things the studio has done. */
async function setupOf(prisma: Db, companyId: string): Promise<HomeSetup> {
  const [profile, person, enquiry, photo, link] = await Promise.all([
    prisma.studioProfile.findFirst({
      where: {
        companyId,
        OR: [
          { logoKey: { not: null } },
          { tagline: { not: null } },
          { accentColor: { not: null } },
        ],
      },
      select: { companyId: true },
    }),
    prisma.photographer.findFirst({ where: { companyId, deletedAt: null }, select: { id: true } }),
    prisma.enquiry.findFirst({ where: { companyId, deletedAt: null }, select: { id: true } }),
    prisma.image.findFirst({
      where: {
        companyId,
        deletedAt: null,
        status: 'UPLOADED',
        project: { isImported: false, deletedAt: null },
      },
      select: { id: true },
    }),
    prisma.shareLink.findFirst({ where: { companyId }, select: { id: true } }),
  ]);
  const done = { profile, team: person, enquiry, photos: photo, gallery: link };
  const steps = SETUP_STEPS.map((step) => ({ step, done: done[step] !== null }));
  return { done: steps.every((item) => item.done), steps };
}

/**
 * For each event shown, the other scheduled events of the studio its photographers are on, on a
 * shared day. One query for all of them.
 */
async function addClashes(
  prisma: Db,
  companyId: string,
  events: DatedEvent[],
): Promise<HomeEvent[]> {
  const people = [...new Set(events.flatMap((event) => event.photographers.map((p) => p.id)))];
  if (people.length === 0) return events.map((event) => ({ ...event, clashes: [] }));
  const first = events.reduce(
    (min, event) => (event.dateFrom < min ? event.dateFrom : min),
    events[0]!.dateFrom,
  );
  const last = events.reduce(
    (max, event) => (event.dateTo > max ? event.dateTo : max),
    events[0]!.dateTo,
  );
  const bookings = await prisma.eventPhotographer.findMany({
    where: {
      companyId,
      photographerId: { in: people },
      event: {
        deletedAt: null,
        status: 'SCHEDULED',
        project: { deletedAt: null },
        dateFrom: { lte: fromDay(last)! },
        dateTo: { gte: fromDay(first)! },
      },
    },
    select: {
      photographer: place,
      event: { select: { id: true, name: true, dateFrom: true, dateTo: true, project: place } },
    },
  });
  return events.map((event) => {
    const crew = new Set(event.photographers.map((person) => person.id));
    const clashes = bookings
      .filter(
        ({ photographer, event: other }) =>
          other.id !== event.id &&
          crew.has(photographer.id) &&
          eventsOverlap(event, { dateFrom: toDay(other.dateFrom), dateTo: toDay(other.dateTo) }),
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
