import { homeResponseSchema, type HomeResponse } from '@shotroom/shared';
import { requestJson } from '../api/http';

/** "2027-02-14": the calendar day where the browser is, not in UTC. */
export function localToday(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Everything the Home page shows, in one request. */
export function getHome(
  options: { today?: string; signal?: AbortSignal } = {},
  fetchApi?: typeof fetch,
): Promise<HomeResponse> {
  const today = options.today ?? localToday();
  return requestJson(homeResponseSchema, `/home?today=${today}`, {
    signal: options.signal,
    fetchApi,
    fallback: 'Could not load Home.',
  });
}
