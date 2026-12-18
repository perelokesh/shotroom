// The Home page: what needs the studio's attention, in one request (GET /home).
import { z } from 'zod';
import { activityItemSchema } from './activity';
import { calendarDaySchema } from './crm';

/** How many items each section of Home lists. Its count says how many there are in all. */
export const HOME_SECTION_LIMIT = 10;

/** Enquiries still open and unchanged for this many days are waiting for a reply. */
export const HOME_FOLLOW_UP_DAYS = 3;

/** Events starting within this many days of today are "Coming up". */
export const HOME_UPCOMING_DAYS = 14;

/** Share links ending within this many days are waiting to be extended or let go. */
export const HOME_LINK_EXPIRY_DAYS = 7;

/**
 * ?today=2027-02-14: the studio's own calendar day, from the browser. The API accepts it only
 * within one day of its own (UTC) date, so a studio in India sees the right "tomorrow" after
 * midnight there, and a wrong clock cannot ask for another week.
 */
export const homeQuerySchema = z.object({ today: calendarDaySchema.optional() });

const place = z.object({ id: z.uuid(), name: z.string() });

/** One event, with who shoots it and where any of them is booked on the same day. */
export const homeEventSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  date: calendarDaySchema,
  days: z.number().int().positive(),
  startTime: z.string().nullable(),
  location: z.string().nullable(),
  project: place,
  photographers: z.array(z.object({ id: z.uuid(), name: z.string(), role: z.string().nullable() })),
  /** Other live events of the studio that one of this event's photographers is also on that day. */
  clashes: z.array(
    z.object({
      photographer: place,
      event: place,
      project: place,
    }),
  ),
});
export type HomeEvent = z.infer<typeof homeEventSchema>;

/** Something the studio has left to do. */
export const homeWaitingItemSchema = z.discriminatedUnion('kind', [
  /** The event is over and no photo has been put under it. */
  z.object({
    kind: z.literal('event-without-photos'),
    event: place.extend({ date: calendarDaySchema, days: z.number().int().positive() }),
    project: place,
  }),
  /** An open enquiry (new, contacted or quoted) nobody has changed for HOME_FOLLOW_UP_DAYS. */
  z.object({
    kind: z.literal('enquiry-follow-up'),
    enquiry: place.extend({
      status: z.enum(['NEW', 'CONTACTED', 'QUOTED']),
      updatedAt: z.iso.datetime(),
    }),
  }),
  /** A link that still works but ends within HOME_LINK_EXPIRY_DAYS. */
  z.object({
    kind: z.literal('link-expiring'),
    link: place.extend({ expiresAt: z.iso.datetime() }),
    project: place,
  }),
]);
export type HomeWaitingItem = z.infer<typeof homeWaitingItemSchema>;

const section = <T extends z.ZodType>(item: T) =>
  z.object({
    /** How many there are in all; `items` holds the first HOME_SECTION_LIMIT. */
    count: z.number().int().nonnegative(),
    items: z.array(item).max(HOME_SECTION_LIMIT),
  });

export const homeResponseSchema = z.object({
  /** The calendar day the lists were made for. */
  today: calendarDaySchema,
  /** Events on any day of which tomorrow is one, soonest start first. */
  tomorrow: section(homeEventSchema),
  /**
   * Instalments due or overdue. Payments do not exist yet (Stage 4), so this is always
   * `available: false` with no items: the page says so, and never shows made-up amounts.
   */
  payments: z.object({
    available: z.literal(false),
    count: z.literal(0),
    items: z.array(z.never()).max(0),
  }),
  /** Events from today to HOME_UPCOMING_DAYS days ahead, except those already under tomorrow. */
  upcoming: section(homeEventSchema),
  /** Events over with no photos, enquiries waiting for a reply and links about to end. */
  waiting: section(homeWaitingItemSchema),
  /** The newest lines of the activity log. */
  activity: section(activityItemSchema),
});
export type HomeResponse = z.infer<typeof homeResponseSchema>;
