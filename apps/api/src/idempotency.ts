// Writes the browser may send twice (a double click, a retry after a lost answer): Confirm deal,
// New project and the instalment plan. With an Idempotency-Key header the first answer is kept for
// 24 hours. The same key and body get that answer again without writing anything; the same key with
// another body is refused (422). Without the header the write simply runs.
import { createHash } from 'node:crypto';
import type { Db, Prisma } from '@shotroom/db';
import { IDEMPOTENCY_MISMATCH } from '@shotroom/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { isUniqueViolation } from './crm-common';
import { fail } from './http';

/** How long an answer is kept. */
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export interface IdempotencyStore {
  find(
    companyId: string,
    scope: string,
    key: string,
    now: Date,
  ): Promise<{ bodyHash: string; statusCode: number; response: unknown } | null>;
  /** False when another request stored the same key first. */
  save(entry: {
    companyId: string;
    scope: string;
    key: string;
    bodyHash: string;
    statusCode: number;
    response: unknown;
    expiresAt: Date;
  }): Promise<boolean>;
}

/** Stores nothing: every request runs. For tests that are not about this. */
export const noIdempotency: IdempotencyStore = {
  find: async () => null,
  save: async () => true,
};

export function createPrismaIdempotencyStore(prisma: Db): IdempotencyStore {
  return {
    async find(companyId, scope, key, now) {
      return prisma.idempotencyKey.findFirst({
        where: { companyId, scope, key, expiresAt: { gt: now } },
        select: { bodyHash: true, statusCode: true, response: true },
      });
    },
    async save(entry) {
      try {
        // An expired key of the same name is replaced.
        await prisma.idempotencyKey.deleteMany({
          where: {
            companyId: entry.companyId,
            scope: entry.scope,
            key: entry.key,
            expiresAt: { lte: new Date() },
          },
        });
        await prisma.idempotencyKey.create({
          data: { ...entry, response: entry.response as Prisma.InputJsonValue },
          select: { id: true },
        });
        return true;
      } catch (error) {
        if (isUniqueViolation(error)) return false;
        throw error;
      }
    },
  };
}

/** SHA-256 of the body as JSON, with the keys in order, so the same body always hashes the same. */
export function hashBody(body: unknown): string {
  return createHash('sha256').update(stableJson(body)).digest('hex');
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** The Idempotency-Key header: 8 to 200 visible characters. Undefined: none sent. Null: bad (400 sent). */
export function readIdempotencyKey(
  request: FastifyRequest,
  reply: FastifyReply,
): string | undefined | null {
  const header = request.headers['idempotency-key'];
  if (header === undefined) return undefined;
  const key = Array.isArray(header) ? header[0] : header;
  if (!key || !/^[\x21-\x7e]{8,200}$/.test(key)) {
    void fail(reply, 400, 'The Idempotency-Key header must be 8 to 200 characters.');
    return null;
  }
  return key;
}

/**
 * Runs `write` once per key: sends the stored answer for a repeat, 422 for a key reused with another
 * body. Only answers below 500 are kept (a crash may be retried). `write` returns the status and body.
 */
export async function onceForKey(
  store: IdempotencyStore,
  request: FastifyRequest,
  reply: FastifyReply,
  options: { companyId: string; scope: string; body: unknown },
  write: () => Promise<{ statusCode: number; body: unknown }>,
): Promise<FastifyReply> {
  const key = readIdempotencyKey(request, reply);
  if (key === null) return reply;
  if (key === undefined) {
    const answer = await write();
    return reply.code(answer.statusCode).send(answer.body);
  }
  const bodyHash = hashBody(options.body);
  const now = new Date();
  const stored = await store.find(options.companyId, options.scope, key, now);
  if (stored) {
    if (stored.bodyHash !== bodyHash) return fail(reply, 422, IDEMPOTENCY_MISMATCH);
    return reply.code(stored.statusCode).header('idempotent-replay', 'true').send(stored.response);
  }
  const answer = await write();
  if (answer.statusCode < 500) {
    const saved = await store.save({
      companyId: options.companyId,
      scope: options.scope,
      key,
      bodyHash,
      statusCode: answer.statusCode,
      response: answer.body,
      expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
    });
    if (!saved) {
      // Another request with the same key finished first: its answer is the one that counts.
      const first = await store.find(options.companyId, options.scope, key, new Date());
      if (first) {
        if (first.bodyHash !== bodyHash) return fail(reply, 422, IDEMPOTENCY_MISMATCH);
        return reply
          .code(first.statusCode)
          .header('idempotent-replay', 'true')
          .send(first.response);
      }
    }
  }
  return reply.code(answer.statusCode).send(answer.body);
}
