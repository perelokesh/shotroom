import { z } from 'zod';

// The studio's activity log: what members did, newest first. Each kind has its own details
// (`payload`); the project, event and person come with every line.

/** Every kind of line. A new kind is added here, with its payload below. */
export const activityKindSchema = z.enum([
  /** An enquiry was typed in. */
  'enquiry.logged',
  /** An enquiry's status changed by hand. */
  'enquiry.status_changed',
  /** An enquiry was converted into a project. */
  'deal.confirmed',
  /** A project was made without an enquiry (New project, from Clients). */
  'project.created',
  /** An event was added to a project. */
  'event.added',
  /** An event's details, days or team changed, or it was cancelled. */
  'event.changed',
  /** Someone was booked on two events the same day, and the studio chose to keep it. */
  'clash.accepted',
  /** A person was added to the team, changed, or taken off it. */
  'team.changed',
  /** A project's instalment plan was set or replaced. */
  'instalments.set',
  /** A project's delivery moved (photos in, gallery sent, delivered, or back). */
  'delivery.changed',
  /** Photos of one upload batch arrived in one project; `count` says how many. */
  'photos.uploaded',
  /** Photos were moved to this project or put under one of its events; `count` says how many. */
  'photos.moved',
  /** A share link was made for a project. */
  'share.created',
  /** A share link was turned off. */
  'share.revoked',
  /** A client opened a share link; one line per link, browser and day, counted. */
  'share.opened',
  /** A client liked photos of a share link; one line per link and day, counted. */
  'photos.liked',
  /** A client downloaded from a share link; one line per link and day, counted. */
  'download.requested',
]);
export type ActivityKind = z.infer<typeof activityKindSchema>;

/** What each kind keeps, as it was at the time (a link renamed later keeps its old name here). */
const enquiryStatus = z.enum(['NEW', 'TALKING', 'BOOKED', 'NOT_BOOKED']);
const deliveryStatus = z.enum(['AWAITING_EVENT', 'PHOTOS_IN', 'GALLERY_SENT', 'DELIVERED']);
const link = { shareLinkId: z.string(), name: z.string() };

export const activityPayloadSchemas = {
  'enquiry.logged': z.object({ enquiryId: z.string(), name: z.string() }),
  'enquiry.status_changed': z.object({
    enquiryId: z.string(),
    name: z.string(),
    from: enquiryStatus,
    to: enquiryStatus,
    lostReason: z.string().nullable(),
  }),
  'deal.confirmed': z.object({ enquiryId: z.string(), clientName: z.string() }),
  'project.created': z.object({ clientName: z.string() }),
  'event.added': z.object({ name: z.string() }),
  'event.changed': z.object({
    name: z.string(),
    /** Which parts changed: "details", "days", "team", "cancelled". */
    changes: z.array(z.enum(['details', 'days', 'team', 'cancelled'])).min(1),
  }),
  'clash.accepted': z.object({ eventName: z.string(), people: z.array(z.string()).min(1) }),
  'team.changed': z.object({
    photographerId: z.string(),
    name: z.string(),
    change: z.enum(['added', 'updated', 'deactivated', 'reactivated']),
  }),
  'instalments.set': z.object({ count: z.number().int(), totalPaise: z.number().int() }),
  'delivery.changed': z.object({
    from: deliveryStatus,
    to: deliveryStatus,
    reason: z.string().nullable(),
  }),
  'photos.uploaded': z.object({}),
  'photos.moved': z.object({}),
  'share.created': z.object({ ...link, photoCount: z.number().int() }),
  'share.revoked': z.object(link),
  'share.opened': z.object(link),
  'photos.liked': z.object(link),
  'download.requested': z.object(link),
} satisfies Record<ActivityKind, z.ZodType>;
export type ActivityPayload<K extends ActivityKind> = z.infer<(typeof activityPayloadSchemas)[K]>;

/** A project or event a line links to. `deleted`: it was deleted since, so there is nothing to open. */
const placeSchema = z.object({ id: z.string(), name: z.string(), deleted: z.boolean() });

const line = <K extends ActivityKind>(kind: K) =>
  z.object({
    id: z.string(),
    kind: z.literal(kind),
    createdAt: z.iso.datetime(),
    /** How many things the line stands for: the photos of an upload batch. 1 otherwise. */
    count: z.number().int().min(1),
    /** Who did it. Null: the account was removed, or no person did. */
    actor: z.object({ id: z.string(), name: z.string() }).nullable(),
    project: placeSchema.nullable(),
    event: placeSchema.nullable(),
    payload: activityPayloadSchemas[kind],
  });

export const activityItemSchema = z.discriminatedUnion('kind', [
  line('enquiry.logged'),
  line('enquiry.status_changed'),
  line('deal.confirmed'),
  line('project.created'),
  line('event.added'),
  line('event.changed'),
  line('clash.accepted'),
  line('team.changed'),
  line('instalments.set'),
  line('delivery.changed'),
  line('photos.uploaded'),
  line('photos.moved'),
  line('share.created'),
  line('share.revoked'),
  line('share.opened'),
  line('photos.liked'),
  line('download.requested'),
]);
export type ActivityItem = z.infer<typeof activityItemSchema>;

/** GET /activity?projectId=&kind=&from=&to=&cursor=. from and to are IST days, both counted. */
export const activityQuerySchema = z
  .object({
    projectId: z.uuid().optional(),
    kind: activityKindSchema.optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    cursor: z.string().min(1).optional(),
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: 'from is after to',
    path: ['to'],
  });
export type ActivityQuery = z.infer<typeof activityQuerySchema>;

/** One page, newest first. `nextCursor` asks for the next page; null at the end. */
export const activityListResponseSchema = z.object({
  items: z.array(activityItemSchema),
  nextCursor: z.string().nullable(),
});
export type ActivityListResponse = z.infer<typeof activityListResponseSchema>;

/** How many lines one page holds. */
export const ACTIVITY_PAGE_SIZE = 50;
