import { z } from 'zod';

// The studio's CRM: enquiries, the projects they become, each project's events, and the team that
// shoots them. In MVP 1 the studio enters enquiries itself.
//
// Update requests: a field left out stays as it is; null clears an optional field.

/** A calendar day as "2027-02-14". No time and no time zone: a wedding is on a day, wherever it is. */
export const calendarDaySchema = z.iso.date();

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

/** Every update must change something. */
const changesSomething = (change: object) =>
  Object.values(change).some((value) => value !== undefined);
const CHANGE_NOTHING = { message: 'change at least one field' };

/** One page of a list, newest first. `nextCursor` asks for the next page; null at the end. */
const page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });

// --- Enquiries ---------------------------------------------------------------------------------

export const ENQUIRY_STATUSES = ['NEW', 'CONTACTED', 'QUOTED', 'BOOKED', 'LOST'] as const;
export const enquiryStatusSchema = z.enum(ENQUIRY_STATUSES);
export type EnquiryStatus = z.infer<typeof enquiryStatusSchema>;
/** The statuses a studio sets by hand. BOOKED comes only from converting the enquiry. */
export const manualEnquiryStatusSchema = enquiryStatusSchema.exclude(['BOOKED']);

const enquiryFields = {
  name,
  email,
  phone: optionalText(40),
  eventType: optionalText(60),
  eventDate: calendarDaySchema.nullable().optional(),
  location: optionalText(200),
  message: optionalText(5000),
};

export const createEnquiryRequestSchema = z.object({
  ...enquiryFields,
  status: manualEnquiryStatusSchema.optional(),
});
export type CreateEnquiryRequest = z.input<typeof createEnquiryRequestSchema>;
/** A create request after checking: trimmed, emails in lower case, empty strings as null. */
export type NewEnquiry = z.output<typeof createEnquiryRequestSchema>;

export const updateEnquiryRequestSchema = z
  .object({ ...enquiryFields, name: name.optional(), status: manualEnquiryStatusSchema.optional() })
  .refine(changesSomething, CHANGE_NOTHING);
export type UpdateEnquiryRequest = z.input<typeof updateEnquiryRequestSchema>;
export type EnquiryChange = z.output<typeof updateEnquiryRequestSchema>;

export const enquirySchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  eventType: z.string().nullable(),
  eventDate: calendarDaySchema.nullable(),
  location: z.string().nullable(),
  message: z.string().nullable(),
  status: enquiryStatusSchema,
  /** The project it was converted into; null until it is booked. */
  projectId: z.string().nullable(),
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

// --- Projects ----------------------------------------------------------------------------------

export const PROJECT_STATUSES = ['PLANNED', 'IN_PROGRESS', 'DELIVERED', 'CANCELLED'] as const;
export const projectStatusSchema = z.enum(PROJECT_STATUSES);
export type ProjectStatus = z.infer<typeof projectStatusSchema>;

export const updateProjectRequestSchema = z
  .object({
    name: name.optional(),
    status: projectStatusSchema.optional(),
    date: calendarDaySchema.nullable().optional(),
    notes: optionalText(5000),
  })
  .refine(changesSomething, CHANGE_NOTHING);
export type UpdateProjectRequest = z.input<typeof updateProjectRequestSchema>;
export type ProjectChange = z.output<typeof updateProjectRequestSchema>;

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
  date: calendarDaySchema.nullable(),
  notes: z.string().nullable(),
  /** Null for a project with no client, such as "Imported photos". */
  client: projectClientSchema.nullable(),
  /** True for the studio's "Imported photos": the photos and links from before projects. */
  isImported: z.boolean(),
  enquiryId: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Project = z.infer<typeof projectSchema>;

// --- Team --------------------------------------------------------------------------------------

/** What a person on the team does. One person can do several. */
export const PHOTOGRAPHER_PROFESSIONS = [
  'PHOTOGRAPHER',
  'VIDEOGRAPHER',
  'SECOND_SHOOTER',
  'EDITOR',
  'DRONE',
] as const;
export const photographerProfessionSchema = z.enum(PHOTOGRAPHER_PROFESSIONS);
export type PhotographerProfession = z.infer<typeof photographerProfessionSchema>;
const professions = z
  .array(photographerProfessionSchema)
  .max(PHOTOGRAPHER_PROFESSIONS.length)
  .refine((list) => new Set(list).size === list.length, 'each profession once');

export const createPhotographerRequestSchema = z.object({
  name,
  email,
  phone: optionalText(40),
  professions: professions.optional(),
});
export type CreatePhotographerRequest = z.input<typeof createPhotographerRequestSchema>;
export type NewPhotographer = z.output<typeof createPhotographerRequestSchema>;

/** `active: false` takes someone off the team; past events still show them. */
export const updatePhotographerRequestSchema = z
  .object({
    name: name.optional(),
    email,
    phone: optionalText(40),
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
  createdAt: z.iso.datetime(),
});
export type Photographer = z.infer<typeof photographerSchema>;

export const photographerResponseSchema = z.object({ photographer: photographerSchema });
export type PhotographerResponse = z.infer<typeof photographerResponseSchema>;
export const teamListResponseSchema = page(photographerSchema);
export type TeamListResponse = z.infer<typeof teamListResponseSchema>;

// --- Events ------------------------------------------------------------------------------------

/** Who shoots an event. Sending the list replaces the one there was. */
export const eventAssignmentSchema = z.object({
  photographerId: z.uuid(),
  role: optionalText(60),
});
const assignments = z
  .array(eventAssignmentSchema)
  .max(20)
  .refine(
    (list) => new Set(list.map((item) => item.photographerId)).size === list.length,
    'each photographer once',
  );

/** The longest event, in days. Longer shoots are several events. */
export const EVENT_MAX_DAYS = 14;

const eventFields = {
  name: shortText(120),
  date: calendarDaySchema.nullable().optional(),
  /** "16:30", the time at the venue. */
  startTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a time such as 16:30')
    .nullable()
    .optional()
    .or(z.literal('').transform(() => null)),
  /** How many days in a row it runs, from `date`. */
  days: z.number().int().min(1).max(EVENT_MAX_DAYS).optional(),
  location: optionalText(200),
  notes: optionalText(5000),
  photographers: assignments.optional(),
  /**
   * Save even though a photographer is on another event on one of these days. Without it such a save
   * answers 409 with the clashes (doubleBookingResponseSchema), so the studio can decide.
   */
  allowDoubleBooking: z.boolean().optional(),
};

export const createEventRequestSchema = z.object(eventFields);
export type CreateEventRequest = z.input<typeof createEventRequestSchema>;
export type NewEvent = z.output<typeof createEventRequestSchema>;

export const updateEventRequestSchema = z
  .object({ ...eventFields, name: eventFields.name.optional() })
  .refine(({ allowDoubleBooking: _, ...change }) => changesSomething(change), CHANGE_NOTHING);
export type UpdateEventRequest = z.input<typeof updateEventRequestSchema>;
export type EventEdit = z.output<typeof updateEventRequestSchema>;

export const eventSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  date: calendarDaySchema.nullable(),
  startTime: z.string().nullable(),
  days: z.number().int(),
  location: z.string().nullable(),
  notes: z.string().nullable(),
  photographers: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      role: z.string().nullable(),
      active: z.boolean(),
    }),
  ),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ProjectEvent = z.infer<typeof eventSchema>;

export const eventResponseSchema = z.object({ event: eventSchema });
export type EventResponse = z.infer<typeof eventResponseSchema>;

/** A photographer already on another event that shares a day with the one being saved. */
export const eventClashSchema = z.object({
  photographer: z.object({ id: z.string(), name: z.string() }),
  event: z.object({
    id: z.string(),
    name: z.string(),
    date: calendarDaySchema,
    days: z.number().int(),
  }),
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
  date: calendarDaySchema.nullable(),
  days: z.number().int(),
  startTime: z.string().nullable(),
  location: z.string().nullable(),
  role: z.string().nullable(),
  project: z.object({ id: z.string(), name: z.string() }),
  clashesWith: z.array(z.object({ id: z.string(), name: z.string(), projectName: z.string() })),
});
export type PhotographerEvent = z.infer<typeof photographerEventSchema>;

/** GET /team/:id/events: their events from today on, soonest first, then the undated ones. */
export const photographerEventsResponseSchema = z.object({
  events: z.array(photographerEventSchema),
});
export type PhotographerEventsResponse = z.infer<typeof photographerEventsResponseSchema>;

/** The days an event covers, as [first, last], or null when it has no date. */
export function eventDays(event: { date: string | null; days: number }): [string, string] | null {
  if (!event.date) return null;
  const last = new Date(`${event.date}T00:00:00.000Z`);
  last.setUTCDate(last.getUTCDate() + Math.max(1, event.days) - 1);
  return [event.date, last.toISOString().slice(0, 10)];
}

/** True when two dated events share at least one day. */
export function eventsOverlap(
  a: { date: string | null; days: number },
  b: { date: string | null; days: number },
): boolean {
  const first = eventDays(a);
  const second = eventDays(b);
  return !!first && !!second && first[0] <= second[1] && second[0] <= first[1];
}

// --- Projects, with their events ---------------------------------------------------------------

export const projectDetailSchema = projectSchema.extend({ events: z.array(eventSchema) });
export type ProjectDetail = z.infer<typeof projectDetailSchema>;

export const projectResponseSchema = z.object({ project: projectDetailSchema });
/** A project with photos cannot be deleted. Move or delete the photos first, or archive it by status. */
export const deleteProjectBlockedSchema = z.object({
  error: z.string(),
  photoCount: z.number().int().positive(),
});
export type DeleteProjectBlocked = z.infer<typeof deleteProjectBlockedSchema>;
export type ProjectResponse = z.infer<typeof projectResponseSchema>;
export const projectListResponseSchema = page(projectSchema);
export type ProjectListResponse = z.infer<typeof projectListResponseSchema>;

/**
 * Turning an enquiry into a booked project, in one step. The project name defaults to the enquiry's.
 * `client` defaults to the enquiry's name, email and phone; a client of the studio with the same
 * email is reused as it is. `firstEvent` adds the project's first event and who shoots it.
 */
export const convertEnquiryRequestSchema = z.object({
  projectName: name.optional(),
  client: z.object({ name, email, phone: optionalText(40) }).optional(),
  firstEvent: z.object(eventFields).omit({ allowDoubleBooking: true }).optional(),
  /** As for events: book the first event's team even where they are on another event that day. */
  allowDoubleBooking: z.boolean().optional(),
});
export type ConvertEnquiryRequest = z.input<typeof convertEnquiryRequestSchema>;
export type DealConfirmation = z.output<typeof convertEnquiryRequestSchema>;

export const convertEnquiryResponseSchema = z.object({
  enquiry: enquirySchema,
  project: projectDetailSchema,
});
export type ConvertEnquiryResponse = z.infer<typeof convertEnquiryResponseSchema>;

// --- Photos ------------------------------------------------------------------------------------

/**
 * Moves one photo to another project (`projectId`), puts it under an event (`eventId`), or both.
 * The event must be one of the photo's project, after the move. Moving clears the event unless
 * `eventId` is sent too. A photo in a share link of its project cannot leave it (409).
 */
export const updateImageRequestSchema = z
  .object({ projectId: z.uuid().optional(), eventId: z.uuid().nullable().optional() })
  .refine(changesSomething, CHANGE_NOTHING);
export type UpdateImageRequest = z.infer<typeof updateImageRequestSchema>;
export const updateImageResponseSchema = z.object({
  image: z.object({ id: z.string(), projectId: z.string(), eventId: z.string().nullable() }),
});
export type UpdateImageResponse = z.infer<typeof updateImageResponseSchema>;
