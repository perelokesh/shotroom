// What the CRM routes (enquiries, projects, events, team) share: ids, calendar days, pages and
// validation answers.
import { VERSION_CONFLICT, type VersionConflict } from '@shotroom/shared';
import type { FastifyReply } from 'fastify';
import { fail } from './http';
import type { IllegalMove } from './state';
import { decodeCursor, encodeCursor, type PageCursor } from './images';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How many rows one page of a CRM list holds. */
export const CRM_PAGE_SIZE = 50;

/** A DATE column comes back as midnight UTC; the API speaks "2027-02-14". */
export function toDay(date: Date | null): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

/** "2027-02-14" as the Date Prisma writes into a DATE column. Undefined stays undefined (no change). */
export function fromDay(day: string | null | undefined): Date | null | undefined {
  if (day === undefined || day === null) return day;
  return new Date(`${day}T00:00:00.000Z`);
}

export interface Page<T> {
  items: T[];
  next: PageCursor | null;
}

/** Rows after the cursor, in the order newest first (createdAt, then id, both descending). */
export function afterCursor(after: PageCursor | null) {
  return after
    ? {
        OR: [
          { createdAt: { lt: after.createdAt } },
          { createdAt: after.createdAt, id: { lt: after.id } },
        ],
      }
    : {};
}

export const NEWEST_FIRST = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

/** Cuts the one extra row a query asked for, which tells whether another page follows. */
export function toPage<R extends { createdAt: Date; id: string }, T>(
  rows: R[],
  limit: number,
  map: (row: R) => T,
): Page<T> {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(map),
    next: rows.length > limit && last ? { createdAt: last.createdAt, id: last.id } : null,
  };
}

/** The page as the API sends it. */
export function sendPage<T>(page: Page<T>): { items: T[]; nextCursor: string | null } {
  return { items: page.items, nextCursor: page.next ? encodeCursor(page.next) : null };
}

/** Reads ?cursor=. Undefined: answered 400 already. */
export function readCursor(
  cursor: string | undefined,
  reply: FastifyReply,
): PageCursor | null | undefined {
  if (!cursor) return null;
  const after = decodeCursor(cursor);
  if (!after) {
    void fail(reply, 400, 'That page does not exist. Reload the page.');
    return undefined;
  }
  return after;
}

/**
 * Checks a request body. On failure it answers 400 naming the first field that is wrong, for
 * example "Check email: Invalid email address", and returns null.
 */
export function parseBody<T>(
  schema: {
    safeParse(
      value: unknown,
    ):
      | { success: true; data: T }
      | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
  },
  body: unknown,
  reply: FastifyReply,
): T | null {
  const parsed = schema.safeParse(body ?? {});
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const field = issue?.path.map(String).join('.');
  void fail(
    reply,
    400,
    field ? `Check ${field}: ${issue?.message}` : `Check the request: ${issue?.message}`,
  );
  return null;
}

/** True when the error is Postgres refusing a second row with the same unique value. */
export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: string }).code === 'P2002'
  );
}

/** The 409 for an edit that sent an old version, with the row as it is now. */
export function versionConflict(reply: FastifyReply, current: unknown) {
  return reply.code(409).send({ error: VERSION_CONFLICT, current } satisfies VersionConflict);
}

/** Actor fields for a write by a member: who made it (on create) and who changed it last. */
export const madeBy = (memberId: string | null) => ({
  createdById: memberId,
  updatedById: memberId,
});
export const changedBy = (memberId: string | null) => ({ updatedById: memberId });

/** The start of an IST day, as the instant it is everywhere ("2027-02-14" is 18:30 UTC the day before). */
export function istDayStart(day: string): Date {
  return new Date(`${day}T00:00:00.000+05:30`);
}

/** Answers a refused state move: 409, or 403 when only the owner may make it. */
export function refuseMove(reply: FastifyReply, error: IllegalMove) {
  return fail(reply, error.statusCode, error.message);
}

/** Who is writing: for activity lines (the user) and actor fields (the membership). */
export interface Actor {
  userId: string;
  memberId: string;
}
