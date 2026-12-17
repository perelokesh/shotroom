import {
  createPhotographerRequestSchema,
  photographerResponseSchema,
  teamListResponseSchema,
  updatePhotographerRequestSchema,
  type CreatePhotographerRequest,
  type Photographer,
  type TeamListResponse,
  type UpdatePhotographerRequest,
} from '@shotroom/shared';
import { call } from '../shares/api';

/** One page of the team. `active` true or false shows only those; left out, everyone. */
export async function listTeam(
  options: { active?: boolean; cursor?: string | null; signal?: AbortSignal } = {},
  fetchApi?: typeof fetch,
): Promise<TeamListResponse> {
  const query = new URLSearchParams();
  if (options.active !== undefined) query.set('active', String(options.active));
  if (options.cursor) query.set('cursor', options.cursor);
  const suffix = query.size > 0 ? `?${query}` : '';
  const response = await call(`/team${suffix}`, { signal: options.signal }, fetchApi);
  return teamListResponseSchema.parse(await response.json());
}

/** Everyone on the team who can be put on an event, all pages. */
export async function listActiveTeam(signal?: AbortSignal): Promise<Photographer[]> {
  const people: Photographer[] = [];
  let cursor: string | null = null;
  do {
    const page = await listTeam({ active: true, cursor, signal });
    people.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return people.sort((a, b) => a.name.localeCompare(b.name));
}

export async function createPhotographer(
  input: CreatePhotographerRequest,
  fetchApi?: typeof fetch,
): Promise<Photographer> {
  const body = createPhotographerRequestSchema.parse(input);
  const response = await call('/team', { method: 'POST', body: JSON.stringify(body) }, fetchApi);
  return photographerResponseSchema.parse(await response.json()).photographer;
}

/** Changes someone's details, or takes them off the team with `active: false`. */
export async function updatePhotographer(
  id: string,
  change: UpdatePhotographerRequest,
  fetchApi?: typeof fetch,
): Promise<Photographer> {
  const body = updatePhotographerRequestSchema.parse(change);
  const response = await call(
    `/team/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(body) },
    fetchApi,
  );
  return photographerResponseSchema.parse(await response.json()).photographer;
}
