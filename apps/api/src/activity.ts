// The studio's activity log. recordActivity writes a line inside the transaction of the change it
// describes, so the line and the change are saved together or not at all. GET /activity reads the
// log, newest first, a page at a time, for any member of the studio.
import type { Db, Prisma } from '@shotroom/db';
import {
  ACTIVITY_PAGE_SIZE,
  addCalendarDays,
  activityItemSchema,
  activityPayloadSchemas,
  activityQuerySchema,
  type ActivityItem,
  type ActivityKind,
  type ActivityListResponse,
  type ActivityPayload,
} from '@shotroom/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MemberGuard } from './accounts';
import {
  NEWEST_FIRST,
  afterCursor,
  istDayStart,
  readCursor,
  sendPage,
  toPage,
  type Page,
} from './crm-common';
import { fail } from './http';
import type { PageCursor } from './images';
import { systemAdvance } from './state/delivery';

/** A transaction of the app's client: what `prisma.$transaction(async (tx) => ...)` hands over. */
export type Tx = Parameters<Parameters<Db['$transaction']>[0]>[0];

export interface ActivityInput<K extends ActivityKind> {
  kind: K;
  companyId: string;
  projectId?: string | null;
  eventId?: string | null;
  /** The member who did it, or null when no person did. */
  actor: { userId: string } | null;
  payload: ActivityPayload<K>;
  /**
   * Lines with the same key in one studio are one line that counts up, such as every file of one
   * upload batch into one project. Left out: a line of its own.
   */
  groupKey?: string | null;
}

/**
 * Writes one line of the activity log. Call it with the transaction of the change it describes (the
 * `tx` of `prisma.$transaction`), never with the client itself: a change that is rolled back must
 * leave no line, and a line must never describe a change that did not happen.
 */
export async function recordActivity<K extends ActivityKind>(
  tx: Pick<Tx, 'activityEvent'>,
  input: ActivityInput<K>,
): Promise<void> {
  // A payload that does not match its kind is a bug: it throws, and the change is rolled back too.
  const payload = activityPayloadSchemas[input.kind].parse(input.payload) as Prisma.InputJsonValue;
  const data = {
    kind: input.kind,
    companyId: input.companyId,
    projectId: input.projectId ?? null,
    eventId: input.eventId ?? null,
    actorUserId: input.actor?.userId ?? null,
    payload,
  };
  if (!input.groupKey) {
    await tx.activityEvent.create({ data, select: { id: true } });
    return;
  }
  // One statement (INSERT ... ON CONFLICT DO UPDATE): files of one batch finishing at the same
  // moment count up the same line, and none of them fails on the unique key.
  await tx.activityEvent.upsert({
    where: { companyId_groupKey: { companyId: input.companyId, groupKey: input.groupKey } },
    create: { ...data, groupKey: input.groupKey },
    update: { count: { increment: 1 } },
    select: { id: true },
  });
}

/**
 * The system's own delivery moves (photos in, gallery sent): forward only, never back, and logged
 * naming who caused them (the uploader, the link's maker), if anyone. In the transaction of the
 * change that caused it.
 */
export async function advanceDelivery(
  tx: Pick<Tx, 'project' | 'activityEvent'>,
  companyId: string,
  projectId: string,
  to: 'PHOTOS_IN' | 'GALLERY_SENT',
  actor: { userId: string } | null = null,
): Promise<void> {
  const before = await tx.project.findFirst({
    where: { id: projectId, companyId, deletedAt: null, deliveryStatus: systemAdvance(to) },
    select: { deliveryStatus: true },
  });
  if (!before) return;
  const moved = await tx.project.updateMany({
    where: { id: projectId, companyId, deliveryStatus: before.deliveryStatus },
    data: { deliveryStatus: to, version: { increment: 1 } },
  });
  if (moved.count === 0) return;
  await recordActivity(tx, {
    kind: 'delivery.changed',
    companyId,
    projectId,
    actor,
    payload: { from: before.deliveryStatus, to, reason: null },
  });
}

/** The line that one upload batch into one project counts up. */
export function uploadBatchKey(batchId: string, projectId: string): string {
  return `upload:${batchId}:${projectId}`;
}

export interface ActivityRepo {
  list(query: {
    companyId: string;
    projectId: string | null;
    kind: ActivityKind | null;
    /** IST days, both counted. */
    from?: string | null;
    to?: string | null;
    after: PageCursor | null;
    limit: number;
  }): Promise<Page<ActivityItem>>;
}

const place = { select: { id: true, name: true, deletedAt: true } } as const;

/** What a line of the log is read with; Home reads its newest lines the same way. */
export const ACTIVITY_SELECT = {
  id: true,
  kind: true,
  createdAt: true,
  count: true,
  payload: true,
  actor: { select: { id: true, name: true } },
  project: place,
  event: place,
} satisfies Prisma.ActivityEventSelect;

type ActivityRow = Prisma.ActivityEventGetPayload<{ select: typeof ACTIVITY_SELECT }>;

const toPlace = (row: { id: string; name: string; deletedAt: Date | null } | null) =>
  row ? { id: row.id, name: row.name, deleted: row.deletedAt !== null } : null;

/** A row as the API sends it, or null for a line this version does not know how to show. */
export function toActivityItem(row: ActivityRow): ActivityItem | null {
  const item = activityItemSchema.safeParse({
    id: row.id,
    kind: row.kind,
    createdAt: row.createdAt.toISOString(),
    count: row.count,
    actor: row.actor,
    project: toPlace(row.project),
    event: toPlace(row.event),
    payload: row.payload,
  });
  return item.success ? item.data : null;
}

export function createPrismaActivityRepo(prisma: Db): ActivityRepo {
  return {
    async list({ companyId, projectId, kind, from, to, after, limit }) {
      const rows = await prisma.activityEvent.findMany({
        where: {
          AND: [
            { companyId },
            projectId ? { projectId } : {},
            kind ? { kind } : {},
            from ? { createdAt: { gte: istDayStart(from) } } : {},
            to ? { createdAt: { lt: istDayStart(addCalendarDays(to, 1)) } } : {},
            afterCursor(after),
          ],
        },
        orderBy: NEWEST_FIRST,
        take: limit + 1,
        select: ACTIVITY_SELECT,
      });
      const page = toPage(rows, limit, toActivityItem);
      return { ...page, items: page.items.filter((item) => item !== null) };
    },
  };
}

export function registerActivityRoutes(
  app: FastifyInstance,
  repo: ActivityRepo,
  guard: MemberGuard,
) {
  // ?projectId=<id>&kind=deal.confirmed&cursor=...
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/activity',
    async (request, reply): Promise<ActivityListResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const query = activityQuerySchema.safeParse(request.query);
      if (!query.success) {
        const field = query.error.issues[0]?.path[0];
        return fail(
          reply,
          400,
          field === 'kind'
            ? `Choose one of: ${activityItemSchema.options.map((option) => option.shape.kind.value).join(', ')}.`
            : field === 'projectId'
              ? 'That project does not exist.'
              : field === 'from' || field === 'to'
                ? 'Send from and to as dates such as 2027-02-14, from first.'
                : 'That page does not exist. Reload the page.',
        );
      }
      const after = readCursor(query.data.cursor, reply);
      if (after === undefined) return reply;
      // Another studio's project is not an error: its lines are simply not in this studio's log.
      return sendPage(
        await repo.list({
          companyId: member.companyId,
          projectId: query.data.projectId ?? null,
          kind: query.data.kind ?? null,
          from: query.data.from ?? null,
          to: query.data.to ?? null,
          after,
          limit: ACTIVITY_PAGE_SIZE,
        }),
      );
    },
  );
}
