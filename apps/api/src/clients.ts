// Clients: the people projects are for. GET /clients (the list, with what they did in galleries)
// lives with the share routes; here are one client and changing their details. Any member may read
// and change them; every edit sends the version it read. A new project for a client is POST
// /projects with its clientId.
import type { Db, Prisma } from '@shotroom/db';
import {
  updateClientRequestSchema,
  type ClientChange,
  type ClientDetail,
  type ClientResponse,
  type UpdateClientRequest,
} from '@shotroom/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MemberGuard } from './accounts';
import { UUID, changedBy, isUniqueViolation, parseBody, toDay, type Actor } from './crm-common';
import { fail } from './http';
import { sendChange, type VersionedChange } from './projects';

const CLIENT_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  notes: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  projects: {
    where: { deletedAt: null },
    orderBy: [{ weddingDate: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
    select: { id: true, name: true, weddingDate: true, status: true },
  },
} satisfies Prisma.ClientSelect;

type ClientRow = Prisma.ClientGetPayload<{ select: typeof CLIENT_SELECT }>;

function toClient(row: ClientRow): ClientDetail {
  return {
    ...row,
    projects: row.projects.map((project) => ({
      ...project,
      weddingDate: toDay(project.weddingDate),
    })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export type ClientUpdate =
  | VersionedChange<ClientDetail>
  /** Another client of the studio has that email. */
  | { kind: 'email-taken' };

export interface ClientRepo {
  find(companyId: string, clientId: string): Promise<ClientDetail | null>;
  update(
    companyId: string,
    clientId: string,
    change: ClientChange,
    actor: Actor,
  ): Promise<ClientUpdate>;
}

export function createPrismaClientRepo(prisma: Db): ClientRepo {
  const find = async (companyId: string, clientId: string) => {
    const row = await prisma.client.findFirst({
      where: { id: clientId, companyId, deletedAt: null },
      select: CLIENT_SELECT,
    });
    return row ? toClient(row) : null;
  };
  return {
    find,
    async update(companyId, clientId, { version, ...change }, actor) {
      try {
        const result = await prisma.client.updateMany({
          where: { id: clientId, companyId, deletedAt: null, version },
          data: { ...change, version: { increment: 1 }, ...changedBy(actor.memberId) },
        });
        const current = await find(companyId, clientId);
        if (!current) return { kind: 'missing' };
        return result.count === 0 ? { kind: 'stale', current } : { kind: 'saved', row: current };
      } catch (error) {
        if (isUniqueViolation(error)) return { kind: 'email-taken' };
        throw error;
      }
    },
  };
}

export function registerClientRoutes(app: FastifyInstance, repo: ClientRepo, guard: MemberGuard) {
  app.get<{ Params: { id: string } }>(
    '/clients/:id',
    async (request, reply): Promise<ClientResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const { id } = request.params;
      const client = UUID.test(id) ? await repo.find(member.companyId, id) : null;
      if (!client) return fail(reply, 404, 'Client not found.');
      return { client };
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdateClientRequest }>(
    '/clients/:id',
    async (request, reply) => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const change = parseBody(updateClientRequestSchema, request.body, reply);
      if (!change) return reply;
      const { id } = request.params;
      const result = UUID.test(id)
        ? await repo.update(member.companyId, id, change, member)
        : ({ kind: 'missing' } as const);
      if (result.kind === 'email-taken') {
        return fail(reply, 409, 'Another client of yours has that email.');
      }
      return sendChange(reply, result, 'Client not found.', (client) => ({ client }));
    },
  );
}
