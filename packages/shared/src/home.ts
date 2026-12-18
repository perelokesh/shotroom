// The Home page: what needs the studio's attention, in one request (GET /home).
import { z } from 'zod';
import { activityItemSchema } from './activity';
import { calendarDaySchema, eventRoleSchema } from './crm';

/** How many items each section of Home lists. Its count says how many there are in all. */
export const HOME_SECTION_LIMIT = 10;

/**
 * Open enquiries wait for a reply once their follow-up day comes, or, with no follow-up day,
 * once nobody has changed them for this many days.
 */
export const HOME_FOLLOW_UP_DAYS = 3;

/** Events starting within this many days of today are "Coming up". */
export const HOME_UPCOMING_DAYS = 14;

/** Share links ending within this many days are waiting to be extended or let go. */
export const HOME_LINK_EXPIRY_DAYS = 7;

/**
 * ?today=2027-02-14 (optional): the calendar day to show. Left out, it is today in India (IST).
 * Accepted only within one day of that, so a wrong clock cannot ask for another week.
 */
export const homeQuerySchema = z.object({ today: calendarDaySchema.optional() });

const place = z.object({ id: z.uuid(), name: z.string() });

/** One event, with who shoots it and where any of them is booked on the same day. */
export const homeEventSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  dateFrom: calendarDaySchema,
  dateTo: calendarDaySchema,
  startTime: z.string().nullable(),
  venue: z.string().nullable(),
  project: place,
  photographers: z.array(
    z.object({ id: z.uuid(), name: z.string(), role: eventRoleSchema.nullable() }),
  ),
  /** Other scheduled events of the studio one of its photographers is also on, on a shared day. */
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
  /** A confirmed project past the day its photos were promised, not delivered yet. */
  z.object({
    kind: z.literal('delivery-due'),
    project: place.extend({
      deliveryDueDate: calendarDaySchema,
      deliveryStatus: z.enum(['AWAITING_EVENT', 'PHOTOS_IN', 'GALLERY_SENT']),
    }),
  }),
  /** The event is over and no photo has been put under it. */
  z.object({
    kind: z.literal('event-without-photos'),
    event: place.extend({ dateFrom: calendarDaySchema, dateTo: calendarDaySchema }),
    project: place,
  }),
  /**
   * An open enquiry (new or talking) whose follow-up day has come, or, with none set, that nobody
   * changed for HOME_FOLLOW_UP_DAYS.
   */
  z.object({
    kind: z.literal('enquiry-follow-up'),
    enquiry: place.extend({
      status: z.enum(['NEW', 'TALKING']),
      followUpAt: calendarDaySchema.nullable(),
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

/** The first things a new studio does. Home shows the list until all five are done. */
export const SETUP_STEPS = ['profile', 'team', 'enquiry', 'photos', 'gallery'] as const;
export const setupStepSchema = z.enum(SETUP_STEPS);
export type SetupStep = z.infer<typeof setupStepSchema>;

export const homeSetupSchema = z.object({
  /** All five done: the list is hidden. */
  done: z.boolean(),
  steps: z.array(z.object({ step: setupStepSchema, done: z.boolean() })).length(SETUP_STEPS.length),
});
export type HomeSetup = z.infer<typeof homeSetupSchema>;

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
  /**
   * Deliveries past due, links about to end, enquiries waiting for a reply and events over with no
   * photos. Read-only galleries (Stage 2B) and failed messages (Stage 6) join when those exist.
   */
  waiting: section(homeWaitingItemSchema),
  /** The setup checklist. */
  setup: homeSetupSchema,
  /** The newest lines of the activity log. */
  activity: section(activityItemSchema),
});
export type HomeResponse = z.infer<typeof homeResponseSchema>;
