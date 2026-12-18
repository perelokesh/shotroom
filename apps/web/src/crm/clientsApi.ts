import {
  clientResponseSchema,
  updateClientRequestSchema,
  type ClientDetail,
  type UpdateClientRequest,
} from '@shotroom/shared';
import { requestJson } from '../api/http';

/** One client, with their projects. The list is fetchClients in shares/api.ts. */
export async function getClient(
  id: string,
  signal?: AbortSignal,
  fetchApi?: typeof fetch,
): Promise<ClientDetail> {
  const answer = await requestJson(clientResponseSchema, `/clients/${encodeURIComponent(id)}`, {
    signal,
    fetchApi,
    fallback: 'Could not load the client.',
  });
  return answer.client;
}

/** Changes a client's details or notes, with the version read. */
export async function updateClient(
  id: string,
  change: UpdateClientRequest,
  fetchApi?: typeof fetch,
): Promise<ClientDetail> {
  const answer = await requestJson(clientResponseSchema, `/clients/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: updateClientRequestSchema.parse(change),
    fetchApi,
    fallback: 'The client could not be changed.',
  });
  return answer.client;
}
