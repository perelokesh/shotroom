import { z } from 'zod';

// The studio's activity log: what members did, newest first. Each kind has its own details
// (`payload`); the project, event and person come with every line.

/** Every kind of line. A new kind is added here, with its payload below. */
export const activityKindSchema = z.enum([
  /** An enquiry was converted into a project. */
  'deal.confirmed',
  /** An event was added to a project. */
  'event.added',
  /** Photos of one upload batch arrived in one project; `count` says how many. */
  'photos.uploaded',
  /** A share link was made for a project. */
  'share.created',
]);
export type ActivityKind = z.infer<typeof activityKindSchema>;

/** What each kind keeps, as it was at the time (a link renamed later keeps its old name here). */
export const activityPayloadSchemas = {
  'deal.confirmed': z.object({ enquiryId: z.string(), clientName: z.string() }),
  'event.added': z.object({ name: z.string() }),
  'photos.uploaded': z.object({}),
  'share.created': z.object({
    shareLinkId: z.string(),
    name: z.string(),
    photoCount: z.number().int(),
  }),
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
  line('deal.confirmed'),
  line('event.added'),
  line('photos.uploaded'),
  line('share.created'),
]);
export type ActivityItem = z.infer<typeof activityItemSchema>;

/** GET /activity?projectId=&kind=&cursor= */
export const activityQuerySchema = z.object({
  projectId: z.uuid().optional(),
  kind: activityKindSchema.optional(),
  cursor: z.string().min(1).optional(),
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
