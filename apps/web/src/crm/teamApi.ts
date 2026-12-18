import {
  createPhotographerRequestSchema,
  photographerClashesResponseSchema,
  photographerEventsResponseSchema,
  photographerResponseSchema,
  teamListResponseSchema,
  updatePhotographerRequestSchema,
  type CreatePhotographerRequest,
  type Photographer,
  type PhotographerClashesResponse,
  type PhotographerEvent,
  type TeamListResponse,
  type UpdatePhotographerRequest,
} from '@shotroom/shared';
import { requestJson } from '../api/http';

/** One page of the team. `active` true or false shows only those; left out, everyone. */
export async function listTeam(
  options: { active?: boolean; cursor?: string | null; signal?: AbortSignal } = {},
  fetchApi?: typeof fetch,
): Promise<TeamListResponse> {
  const query = new URLSearchParams();
  if (options.active !== undefined) query.set('active', String(options.active));
  if (options.cursor) query.set('cursor', options.cursor);
  const suffix = query.size > 0 ? `?${query}` : '';
  return requestJson(teamListResponseSchema, `/team${suffix}`, {
    signal: options.signal,
    fetchApi,
    fallback: 'Could not load the team.',
  });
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
  const answer = await requestJson(photographerResponseSchema, '/team', {
    method: 'POST',
    body: createPhotographerRequestSchema.parse(input),
    fetchApi,
    fallback: 'The person could not be added.',
  });
  return answer.photographer;
}

/** Changes someone's details, or takes them off the team with `active: false`. */
export async function updatePhotographer(
  id: string,
  change: UpdatePhotographerRequest,
  fetchApi?: typeof fetch,
): Promise<Photographer> {
  const answer = await requestJson(photographerResponseSchema, `/team/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: updatePhotographerRequestSchema.parse(change),
    fetchApi,
    fallback: 'The change could not be saved.',
  });
  return answer.photographer;
}

/** Their events from today on, soonest first, each with the others it shares a day with. */
export async function listPhotographerEvents(
  id: string,
  signal?: AbortSignal,
  fetchApi?: typeof fetch,
): Promise<PhotographerEvent[]> {
  const answer = await requestJson(
    photographerEventsResponseSchema,
    `/team/${encodeURIComponent(id)}/events`,
    { signal, fetchApi, fallback: "Could not load this person's events." },
  );
  return answer.events;
}

/** Each pair of their scheduled events from today on that share a day. */
export async function listPhotographerClashes(
  id: string,
  signal?: AbortSignal,
  fetchApi?: typeof fetch,
): Promise<PhotographerClashesResponse['clashes']> {
  const answer = await requestJson(
    photographerClashesResponseSchema,
    `/team/${encodeURIComponent(id)}/clashes`,
    { signal, fetchApi, fallback: "Could not load this person's clashes." },
  );
  return answer.clashes;
}

/** Everyone on the team, all pages, by name. */
export async function listWholeTeam(signal?: AbortSignal): Promise<Photographer[]> {
  const people: Photographer[] = [];
  let cursor: string | null = null;
  do {
    const page = await listTeam({ cursor, signal });
    people.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return people.sort((a, b) => a.name.localeCompare(b.name));
}
