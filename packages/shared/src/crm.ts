import { z } from 'zod';

// The studio's CRM: enquiries, the clients and projects they become, each project's events and
// instalments, and the team that shoots them. In MVP 1 the studio enters enquiries itself.
//
// Update requests: a field left out stays as it is; null clears an optional field. Every update of a
// versioned row sends the `version` it read; a stale one is refused with 409 and the current row
// (versionConflictSchema).
//
// Days ("today", event days, due dates) are calendar days in India (Asia/Kolkata). Money is whole
// paise, never a float.

/** A calendar day as "2027-02-14". No time and no time zone: a wedding is on a day. */
export const calendarDaySchema = z.iso.date();

/** The time zone every studio day is in (MVP 1 is for studios in India). */
export const STUDIO_TIME_ZONE = 'Asia/Kolkata';

/** Today in India, as "2027-02-14". */
export function istToday(now: Date = new Date()): string {
  // en-CA writes dates as yyyy-mm-dd.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: STUDIO_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** "2027-02-14" plus `days` (which may be negative). */
export function addCalendarDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The largest amount a column of paise holds (a Postgres INTEGER): ₹2,14,74,836.47. */
export const MAX_PAISE = 2_147_483_647;
/** An amount in paise: a whole number, zero or more. */
export const paiseSchema = z.number().int().min(0).max(MAX_PAISE);
const positivePaise = z.number().int().min(1).max(MAX_PAISE);

/** The version of a row, as it was read. */
export const versionSchema = z.number().int().min(1);

const name = z.string().trim().min(1).max(120);
const shortText = (max: number) => z.string().trim().min(1).max(max);
/** Optional text: an empty string means none. */
const optionalText = (max: number) =>
  shortText(max)
    .nullable()
    .optional()
    .or(z.literal('').transform(() => null));
const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email())
  .nullable()
  .optional()
  .or(z.literal('').transform(() => null));

/**
 * A phone number as E.164 ("+919876543210"). Spaces, dashes and brackets are dropped; an Indian
 * mobile number typed without the country code ("98765 43210" or "098765 43210") gets +91.
 */
export function toE164(input: string): string | null {
  const digits = input.replace(/[\s\-().]/g, '');
  const indian = /^0?([6-9]\d{9})$/.exec(digits);
  const full = indian
    ? `+91${indian[1]}`
    : digits.startsWith('00')
      ? `+${digits.slice(2)}`
      : digits;
  return /^\+[1-9]\d{6,14}$/.test(full) ? full : null;
}
const phone = z
  .string()
  .trim()
  .max(40)
  .transform((value, context) => {
    if (value === '') return null;
    const e164 = toE164(value);
    if (!e164) {
      context.addIssue({
        code: 'custom',
        message: 'a phone number with its country code, such as +91 98765 43210',
      });
      return z.NEVER;
    }
    return e164;
  })
  .nullable()
  .optional();

/** Every update must change something besides its version. */
const changesSomething = ({ version: _, ...change }: { version?: number }) =>
  Object.values(change).some((value) => value !== undefined);
const CHANGE_NOTHING = { message: 'change at least one field' };

/** One page of a list, newest first. `nextCursor` asks for the next page; null at the end. */
const page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });

/**
 * The 409 answer to an edit that sent an old version: someone changed the row since it was read.
 * `current` is the row as it is now, in the shape the GET of that row answers.
 */
export const versionConflictSchema = z.object({ error: z.string(), current: z.unknown() });
export type VersionConflict = z.infer<typeof versionConflictSchema>;
export const VERSION_CONFLICT = 'This changed while you were editing. Reload to see the latest.';

// --- Enquiries ---------------------------------------------------------------------------------

export const ENQUIRY_STATUSES = ['NEW', 'TALKING', 'BOOKED', 'NOT_BOOKED'] as const;
export const enquiryStatusSchema = z.enum(ENQUIRY_STATUSES);
export type EnquiryStatus = z.infer<typeof enquiryStatusSchema>;
/** The statuses a studio sets by hand. BOOKED comes only from converting the enquiry. */
export const manualEnquiryStatusSchema = enquiryStatusSchema.exclude(['BOOKED']);
export type ManualEnquiryStatus = z.infer<typeof manualEnquiryStatusSchema>;

export const ENQUIRY_SOURCES = ['MANUAL', 'REFERRAL', 'INSTAGRAM', 'OTHER'] as const;
export const enquirySourceSchema = z.enum(ENQUIRY_SOURCES);
export type EnquirySource = z.infer<typeof enquirySourceSchema>;

const enquiryFields = {
  name,
  email,
  phone,
  source: enquirySourceSchema.optional(),
  eventType: optionalText(60),
  /** The days they asked about, in their words. */
  requestedDates: optionalText(200),
  /** The first day, when it is known. */
  eventDate: calendarDaySchema.nullable().optional(),
  location: optionalText(200),
  message: optionalText(5000),
  /** The price quoted, in paise. */
  quoteAmountPaise: paiseSchema.nullable().optional(),
  /** When to call them again. */
  followUpAt: calendarDaySchema.nullable().optional(),
};

/** A new enquiry is NEW, or TALKING when the studio is already in touch. */
export const createEnquiryRequestSchema = z.object({
  ...enquiryFields,
  status: z.enum(['NEW', 'TALKING']).optional(),
});
export type CreateEnquiryRequest = z.input<typeof createEnquiryRequestSchema>;
/** A create request after checking: trimmed, emails in lower case, empty strings as null. */
export type NewEnquiry = z.output<typeof createEnquiryRequestSchema>;

/** PATCH /enquiries/:id. The status changes through POST /enquiries/:id/status. */
export const updateEnquiryRequestSchema = z
  .object({ ...enquiryFields, name: name.optional(), version: versionSchema })
  .refine(changesSomething, CHANGE_NOTHING);
export type UpdateEnquiryRequest = z.input<typeof updateEnquiryRequestSchema>;
export type EnquiryChange = z.output<typeof updateEnquiryRequestSchema>;

/** POST /enquiries/:id/status. NOT_BOOKED needs the reason. */
export const enquiryStatusRequestSchema = z
  .object({
    version: versionSchema,
    status: manualEnquiryStatusSchema,
    lostReason: optionalText(500),
  })
  .refine((change) => change.status !== 'NOT_BOOKED' || !!change.lostReason, {
    message: 'say why it was not booked',
    path: ['lostReason'],
  });
export type EnquiryStatusRequest = z.input<typeof enquiryStatusRequestSchema>;
export type EnquiryStatusChange = z.output<typeof enquiryStatusRequestSchema>;

export const enquirySchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  source: enquirySourceSchema,
  eventType: z.string().nullable(),
  requestedDates: z.string().nullable(),
  eventDate: calendarDaySchema.nullable(),
  location: z.string().nullable(),
  message: z.string().nullable(),
  quoteAmountPaise: z.number().int().nullable(),
  followUpAt: calendarDaySchema.nullable(),
  status: enquiryStatusSchema,
  lostReason: z.string().nullable(),
  /** The project it was converted into; null until it is booked. */
  convertedProjectId: z.string().nullable(),
  version: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Enquiry = z.infer<typeof enquirySchema>;

export const enquiryResponseSchema = z.object({ enquiry: enquirySchema });
export type EnquiryResponse = z.infer<typeof enquiryResponseSchema>;
export const enquiryListResponseSchema = page(enquirySchema);
export type EnquiryListResponse = z.infer<typeof enquiryListResponseSchema>;

/** A booked enquiry's project name: "Priya & Arjun, Wedding", or just the name. */
export function defaultProjectNameOf(enquiry: { name: string; eventType: string | null }): string {
  return enquiry.eventType ? `${enquiry.name}, ${enquiry.eventType}` : enquiry.name;
}

// --- Clients -----------------------------------------------------------------------------------

export const updateClientRequestSchema = z
  .object({
    version: versionSchema,
    name: name.optional(),
    email,
    phone,
    notes: optionalText(5000),
  })
  .refine(changesSomething, CHANGE_NOTHING);
export type UpdateClientRequest = z.input<typeof updateClientRequestSchema>;
export type ClientChange = z.output<typeof updateClientRequestSchema>;

export const clientDetailSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  notes: z.string().nullable(),
  version: z.number().int(),
  projects: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      weddingDate: calendarDaySchema.nullable(),
      status: z.enum(['CONFIRMED', 'COMPLETED', 'CANCELLED']),
    }),
  ),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ClientDetail = z.infer<typeof clientDetailSchema>;
export const clientResponseSchema = z.object({ client: clientDetailSchema });
export type ClientResponse = z.infer<typeof clientResponseSchema>;

// --- Team --------------------------------------------------------------------------------------

/** What a person on the team does. One person can do several, and does at least one. */
export const PHOTOGRAPHER_PROFESSIONS = [
  'PHOTOGRAPHER',
  'VIDEOGRAPHER',
  'DRONE',
  'CINEMATOGRAPHER',
  'EDITOR',
] as const;
export const photographerProfessionSchema = z.enum(PHOTOGRAPHER_PROFESSIONS);
export type PhotographerProfession = z.infer<typeof photographerProfessionSchema>;
const professions = z
  .array(photographerProfessionSchema)
  .min(1, 'choose at least one')
  .max(PHOTOGRAPHER_PROFESSIONS.length)
  .refine((list) => new Set(list).size === list.length, 'each profession once');

export const createPhotographerRequestSchema = z.object({
  name,
  email,
  phone,
  professions,
});
export type CreatePhotographerRequest = z.input<typeof createPhotographerRequestSchema>;
export type NewPhotographer = z.output<typeof createPhotographerRequestSchema>;

/** `active: false` takes someone off the team; past events still show them. */
export const updatePhotographerRequestSchema = z
  .object({
    version: versionSchema,
    name: name.optional(),
    email,
    phone,
    professions: professions.optional(),
    active: z.boolean().optional(),
  })
  .refine(changesSomething, CHANGE_NOTHING);
export type UpdatePhotographerRequest = z.input<typeof updatePhotographerRequestSchema>;
export type PhotographerChange = z.output<typeof updatePhotographerRequestSchema>;

export const photographerSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  professions: z.array(photographerProfessionSchema),
  active: z.boolean(),
  version: z.number().int(),
  createdAt: z.iso.datetime(),
});
export type Photographer = z.infer<typeof photographerSchema>;

export const photographerResponseSchema = z.object({ photographer: photographerSchema });
export type PhotographerResponse = z.infer<typeof photographerResponseSchema>;
export const teamListResponseSchema = page(photographerSchema);
export type TeamListResponse = z.infer<typeof teamListResponseSchema>;

// --- Events ------------------------------------------------------------------------------------

/** Someone's part on one event. */
export const EVENT_ROLES = ['LEAD', 'SECOND_SHOOTER', 'ASSISTANT', 'OTHER'] as const;
export const eventRoleSchema = z.enum(EVENT_ROLES);
export type EventRole = z.infer<typeof eventRoleSchema>;

export const EVENT_STATUSES = ['SCHEDULED', 'CANCELLED'] as const;
export const eventStatusSchema = z.enum(EVENT_STATUSES);
export type EventStatus = z.infer<typeof eventStatusSchema>;

/** Who shoots an event. Sending the list replaces the one there was. */
export const eventAssignmentSchema = z.object({
  photographerId: z.uuid(),
  role: eventRoleSchema.nullable().optional(),
});
export type EventAssignment = z.infer<typeof eventAssignmentSchema>;
const assignments = z
  .array(eventAssignmentSchema)
  .max(20)
  .refine(
    (list) => new Set(list.map((item) => item.photographerId)).size === list.length,
    'each photographer once',
  );

/** The longest event, in days. Longer shoots are several events. */
export const EVENT_MAX_DAYS = 14;

const startTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a time such as 16:30')
  .nullable()
  .optional()
  .or(z.literal('').transform(() => null));

const eventDetails = {
  name: shortText(120),
  /** The first day. Left out or null: the date is not fixed yet. */
  dateFrom: calendarDaySchema.nullable().optional(),
  /** The last day, the same as dateFrom or later. Left out with a dateFrom: one day. */
  dateTo: calendarDaySchema.nullable().optional(),
  /** "16:30", the time at the venue. */
  startTime,
  venue: optionalText(200),
  notes: optionalText(5000),
};

/** Checks the range: both days or neither, in order, at most EVENT_MAX_DAYS. */
function checkRange(
  range: { dateFrom?: string | null; dateTo?: string | null },
  context: z.RefinementCtx,
) {
  const { dateFrom, dateTo } = range;
  if (dateTo && !dateFrom) {
    context.addIssue({ code: 'custom', path: ['dateFrom'], message: 'give the first day too' });
    return;
  }
  if (!dateFrom || !dateTo) return;
  if (dateTo < dateFrom) {
    context.addIssue({
      code: 'custom',
      path: ['dateTo'],
      message: 'the last day is before the first',
    });
  } else if (dayCount(dateFrom, dateTo) > EVENT_MAX_DAYS) {
    context.addIssue({
      code: 'custom',
      path: ['dateTo'],
      message: `an event runs at most ${EVENT_MAX_DAYS} days`,
    });
  }
}

/** A one-day event when only the first day is given. */
const withLastDay = <T extends { dateFrom?: string | null; dateTo?: string | null }>(event: T) =>
  event.dateFrom && event.dateTo === undefined ? { ...event, dateTo: event.dateFrom } : event;

/** Days from first to last, both counted: 14 Feb to 15 Feb is 2. */
export function dayCount(first: string, last: string): number {
  return (
    Math.round(
      (Date.parse(`${last}T00:00:00.000Z`) - Date.parse(`${first}T00:00:00.000Z`)) / 86_400_000,
    ) + 1
  );
}

/** The first event of a booking (Confirm deal, New project). Its team is `team`. */
export const firstEventSchema = z
  .object(eventDetails)
  .superRefine(checkRange)
  .transform(withLastDay);

/**
 * Save even though a photographer is on another event on one of these days. Without it such a save
 * answers 409 with the clashes (doubleBookingResponseSchema), so the studio can decide.
 */
const acknowledgeClash = z.boolean().optional();

export const createEventRequestSchema = z
  .object({ ...eventDetails, photographers: assignments.optional(), acknowledgeClash })
  .superRefine(checkRange)
  .transform(withLastDay);
export type CreateEventRequest = z.input<typeof createEventRequestSchema>;
export type NewEvent = z.output<typeof createEventRequestSchema>;

/** PATCH /events/:id. status: CANCELLED cancels it (the only move). */
export const updateEventRequestSchema = z
  .object({
    ...eventDetails,
    name: eventDetails.name.optional(),
    status: eventStatusSchema.optional(),
    photographers: assignments.optional(),
    acknowledgeClash,
    version: versionSchema,
  })
  .refine(({ acknowledgeClash: _, ...change }) => changesSomething(change), CHANGE_NOTHING)
  .superRefine(checkRange)
  .transform(withLastDay);
export type UpdateEventRequest = z.input<typeof updateEventRequestSchema>;
export type EventEdit = z.output<typeof updateEventRequestSchema>;

export const eventSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  dateFrom: calendarDaySchema.nullable(),
  dateTo: calendarDaySchema.nullable(),
  startTime: z.string().nullable(),
  venue: z.string().nullable(),
  notes: z.string().nullable(),
  status: eventStatusSchema,
  version: z.number().int(),
  photographers: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      role: eventRoleSchema.nullable(),
      active: z.boolean(),
    }),
  ),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ProjectEvent = z.infer<typeof eventSchema>;

export const eventResponseSchema = z.object({ event: eventSchema });
export type EventResponse = z.infer<typeof eventResponseSchema>;

const eventRange = z.object({
  id: z.string(),
  name: z.string(),
  dateFrom: calendarDaySchema,
  dateTo: calendarDaySchema,
});

/** A photographer already on another scheduled event that shares a day with the one being saved. */
export const eventClashSchema = z.object({
  photographer: z.object({ id: z.string(), name: z.string() }),
  event: eventRange,
  project: z.object({ id: z.string(), name: z.string() }),
});
export type EventClash = z.infer<typeof eventClashSchema>;

/** The 409 answer to an event save that would double-book someone. */
export const doubleBookingResponseSchema = z.object({
  error: z.string(),
  clashes: z.array(eventClashSchema).min(1),
});
export type DoubleBookingResponse = z.infer<typeof doubleBookingResponseSchema>;

/** One event a person on the team is on, and the other events of theirs it shares a day with. */
export const photographerEventSchema = z.object({
  id: z.string(),
  name: z.string(),
  dateFrom: calendarDaySchema.nullable(),
  dateTo: calendarDaySchema.nullable(),
  startTime: z.string().nullable(),
  venue: z.string().nullable(),
  role: eventRoleSchema.nullable(),
  project: z.object({ id: z.string(), name: z.string() }),
  clashesWith: z.array(z.object({ id: z.string(), name: z.string(), projectName: z.string() })),
});
export type PhotographerEvent = z.infer<typeof photographerEventSchema>;

/** GET /team/:id/events: their scheduled events from today on, soonest first, then the undated. */
export const photographerEventsResponseSchema = z.object({
  events: z.array(photographerEventSchema),
});
export type PhotographerEventsResponse = z.infer<typeof photographerEventsResponseSchema>;

/** GET /team/:id/clashes: each pair of their scheduled events, from today on, that share a day. */
export const photographerClashesResponseSchema = z.object({
  clashes: z.array(
    z.object({
      event: eventRange.extend({ project: z.object({ id: z.string(), name: z.string() }) }),
      with: eventRange.extend({ project: z.object({ id: z.string(), name: z.string() }) }),
    }),
  ),
});
export type PhotographerClashesResponse = z.infer<typeof photographerClashesResponseSchema>;

/** The days an event covers, as [first, last], or null when it has no date. */
export function eventDays(event: {
  dateFrom: string | null;
  dateTo: string | null;
}): [string, string] | null {
  if (!event.dateFrom) return null;
  return [event.dateFrom, event.dateTo ?? event.dateFrom];
}

/** True when two dated events share at least one day (both days counted). */
export function eventsOverlap(
  a: { dateFrom: string | null; dateTo: string | null },
  b: { dateFrom: string | null; dateTo: string | null },
): boolean {
  const first = eventDays(a);
  const second = eventDays(b);
  return !!first && !!second && first[0] <= second[1] && second[0] <= first[1];
}

// --- Instalments -------------------------------------------------------------------------------

export const INSTALMENT_STATUSES = ['PENDING', 'PART_PAID', 'PAID', 'CANCELLED'] as const;
export const instalmentStatusSchema = z.enum(INSTALMENT_STATUSES);
export type InstalmentStatus = z.infer<typeof instalmentStatusSchema>;

/** The most instalments a plan has. */
export const INSTALMENTS_MAX = 24;

export const instalmentPlanItemSchema = z.object({
  number: z.number().int().min(1).max(INSTALMENTS_MAX),
  dueDate: calendarDaySchema,
  amountPaise: positivePaise,
});
export type InstalmentPlanItem = z.infer<typeof instalmentPlanItemSchema>;

/** A plan: numbers 1, 2, 3 ... once each. Its amounts must add up to the project's total. */
export const instalmentPlanSchema = z
  .array(instalmentPlanItemSchema)
  .max(INSTALMENTS_MAX)
  .refine(
    (plan) => plan.map((item) => item.number).every((value, index) => value === index + 1),
    'number the instalments 1, 2, 3 in order',
  );

/** The sum of a plan's amounts. */
export const planTotal = (plan: { amountPaise: number }[]) =>
  plan.reduce((sum, item) => sum + item.amountPaise, 0);

export const instalmentSchema = z.object({
  id: z.string(),
  number: z.number().int(),
  dueDate: calendarDaySchema,
  amountPaise: z.number().int(),
  status: instalmentStatusSchema,
  /** Due before today (IST) and not paid. Worked out, never stored. */
  overdue: z.boolean(),
  paidAt: z.iso.datetime().nullable(),
  version: z.number().int(),
});
export type Instalment = z.infer<typeof instalmentSchema>;

/**
 * PUT /projects/:id/instalments: the whole plan, with the project's version. `totalPaise` changes
 * the project's total in the same step; the plan must add up to the total either way. Only while
 * nothing is paid.
 */
export const putInstalmentsRequestSchema = z.object({
  version: versionSchema,
  totalPaise: paiseSchema.optional(),
  instalments: instalmentPlanSchema,
});
export type PutInstalmentsRequest = z.input<typeof putInstalmentsRequestSchema>;
export type InstalmentPlanChange = z.output<typeof putInstalmentsRequestSchema>;

// --- Projects ----------------------------------------------------------------------------------

export const PROJECT_STATUSES = ['CONFIRMED', 'COMPLETED', 'CANCELLED'] as const;
export const projectStatusSchema = z.enum(PROJECT_STATUSES);
export type ProjectStatus = z.infer<typeof projectStatusSchema>;

export const DELIVERY_STATUSES = [
  'AWAITING_EVENT',
  'PHOTOS_IN',
  'GALLERY_SENT',
  'DELIVERED',
] as const;
export const deliveryStatusSchema = z.enum(DELIVERY_STATUSES);
export type DeliveryStatus = z.infer<typeof deliveryStatusSchema>;

/**
 * PATCH /projects/:id. `status: COMPLETED` completes it (the owner, once delivered). The total
 * changes with the instalment plan (PUT /projects/:id/instalments), so the two always add up.
 */
export const updateProjectRequestSchema = z
  .object({
    version: versionSchema,
    name: name.optional(),
    status: projectStatusSchema.optional(),
    weddingDate: calendarDaySchema.nullable().optional(),
    deliveryDueDate: calendarDaySchema.nullable().optional(),
    notes: optionalText(5000),
  })
  .refine(changesSomething, CHANGE_NOTHING);
export type UpdateProjectRequest = z.input<typeof updateProjectRequestSchema>;
export type ProjectChange = z.output<typeof updateProjectRequestSchema>;

/** PATCH /projects/:id/delivery. Forward only; back only by the owner, with a reason. */
export const deliveryRequestSchema = z.object({
  version: versionSchema,
  deliveryStatus: deliveryStatusSchema,
  reason: optionalText(500),
});
export type DeliveryRequest = z.input<typeof deliveryRequestSchema>;
export type DeliveryChange = z.output<typeof deliveryRequestSchema>;

export const projectClientSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
});

export const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: projectStatusSchema,
  deliveryStatus: deliveryStatusSchema,
  deliveryDueDate: calendarDaySchema.nullable(),
  weddingDate: calendarDaySchema.nullable(),
  totalPaise: z.number().int(),
  /** What the paid instalments add up to. Payments are recorded from Stage 4A. */
  paidPaise: z.number().int(),
  retainUntil: calendarDaySchema.nullable(),
  notes: z.string().nullable(),
  /** Null for a project with no client, such as "Imported photos". */
  client: projectClientSchema.nullable(),
  /** True for the studio's "Imported photos": the photos and links from before projects. */
  isImported: z.boolean(),
  enquiryId: z.string().nullable(),
  version: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Project = z.infer<typeof projectSchema>;

export const projectDetailSchema = projectSchema.extend({
  events: z.array(eventSchema),
  instalments: z.array(instalmentSchema),
});
export type ProjectDetail = z.infer<typeof projectDetailSchema>;

export const projectResponseSchema = z.object({ project: projectDetailSchema });
export type ProjectResponse = z.infer<typeof projectResponseSchema>;
/** A project with photos cannot be deleted. Move or delete the photos first. */
export const deleteProjectBlockedSchema = z.object({
  error: z.string(),
  photoCount: z.number().int().positive(),
});
export type DeleteProjectBlocked = z.infer<typeof deleteProjectBlockedSchema>;
export const projectListResponseSchema = page(projectSchema);
export type ProjectListResponse = z.infer<typeof projectListResponseSchema>;

/** GET /projects filters. */
export const projectListQuerySchema = z.object({
  status: projectStatusSchema.optional(),
  deliveryStatus: deliveryStatusSchema.optional(),
  clientId: z.uuid().optional(),
  /** Wedding date from and to, both days counted. */
  from: calendarDaySchema.optional(),
  to: calendarDaySchema.optional(),
  cursor: z.string().min(1).optional(),
});
export type ProjectListQuery = z.infer<typeof projectListQuerySchema>;

// --- Booking: Confirm deal, and New project ----------------------------------------------------

const bookingFields = {
  /** The client. Defaults to the enquiry's name, email and phone. Same email: the same client. */
  client: z.object({ name, email, phone }).optional(),
  project: z
    .object({
      name: name.optional(),
      totalPaise: paiseSchema.optional(),
      weddingDate: calendarDaySchema.nullable().optional(),
      deliveryDueDate: calendarDaySchema.nullable().optional(),
    })
    .optional(),
  firstEvent: firstEventSchema.optional(),
  /** Who shoots the first event. */
  team: assignments.optional(),
  /** Must add up to the project's total (400 otherwise). */
  instalments: instalmentPlanSchema.optional(),
  /** Book the first event's team even where someone is on another event those days. */
  acknowledgeClash,
};

const teamNeedsEvent = (booking: { team?: unknown[]; firstEvent?: unknown }) =>
  !booking.team?.length || !!booking.firstEvent;
const TEAM_NEEDS_EVENT = { message: 'add the first event for its team', path: ['team'] };

/**
 * POST /enquiries/:id/convert, with an Idempotency-Key header: books the enquiry in one step.
 * The project name defaults to the enquiry's; its wedding day to the first event's first day.
 */
export const convertEnquiryRequestSchema = z
  .object(bookingFields)
  .refine(teamNeedsEvent, TEAM_NEEDS_EVENT);
export type ConvertEnquiryRequest = z.input<typeof convertEnquiryRequestSchema>;
export type DealConfirmation = z.output<typeof convertEnquiryRequestSchema>;

export const convertEnquiryResponseSchema = z.object({
  enquiry: enquirySchema,
  project: projectDetailSchema,
});
export type ConvertEnquiryResponse = z.infer<typeof convertEnquiryResponseSchema>;

/**
 * POST /projects, with an Idempotency-Key header: a project without an enquiry, for a client of the
 * studio (`clientId`, from Clients) or a new one (`client`). The project name is required here.
 */
export const createProjectRequestSchema = z
  .object({
    ...bookingFields,
    clientId: z.uuid().optional(),
    project: z.object({
      name,
      totalPaise: paiseSchema.optional(),
      weddingDate: calendarDaySchema.nullable().optional(),
      deliveryDueDate: calendarDaySchema.nullable().optional(),
    }),
  })
  .refine(teamNeedsEvent, TEAM_NEEDS_EVENT)
  .refine((booking) => !!booking.clientId !== !!booking.client, {
    message: 'choose a client, or give a new one',
    path: ['client'],
  });
export type CreateProjectRequest = z.input<typeof createProjectRequestSchema>;
export type NewProjectBooking = z.output<typeof createProjectRequestSchema>;

/** The 422 answer when an Idempotency-Key comes back with another body. */
export const IDEMPOTENCY_MISMATCH =
  'This request was already sent with other details. Reload the page and try again.';

// --- Photos ------------------------------------------------------------------------------------

/**
 * Moves one photo to another project (`projectId`), puts it under an event (`eventId`), or both.
 * The event must be one of the photo's project, after the move. Moving clears the event unless
 * `eventId` is sent too. A photo in a share link of its project cannot leave it (409).
 */
export const updateImageRequestSchema = z
  .object({ projectId: z.uuid().optional(), eventId: z.uuid().nullable().optional() })
  .refine((change) => Object.values(change).some((value) => value !== undefined), CHANGE_NOTHING);
export type UpdateImageRequest = z.infer<typeof updateImageRequestSchema>;
export const updateImageResponseSchema = z.object({
  image: z.object({ id: z.string(), projectId: z.string(), eventId: z.string().nullable() }),
});
export type UpdateImageResponse = z.infer<typeof updateImageResponseSchema>;
