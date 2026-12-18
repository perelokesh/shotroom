import {
  activityListResponseSchema,
  type ActivityKind,
  type ActivityListResponse,
} from '@shotroom/shared';
import { requestJson } from '../api/http';

/** One page of the studio's activity, newest first, filtered by project and kind when given. */
export function listActivity(
  options: {
    projectId?: string | null;
    kind?: ActivityKind | null;
    cursor?: string | null;
    signal?: AbortSignal;
  } = {},
  fetchApi?: typeof fetch,
): Promise<ActivityListResponse> {
  const query = new URLSearchParams();
  if (options.projectId) query.set('projectId', options.projectId);
  if (options.kind) query.set('kind', options.kind);
  if (options.cursor) query.set('cursor', options.cursor);
  const suffix = query.size > 0 ? `?${query}` : '';
  return requestJson(activityListResponseSchema, `/activity${suffix}`, {
    signal: options.signal,
    fetchApi,
    fallback: 'Could not load the activity.',
  });
}
