import { homeResponseSchema, type HomeResponse } from '@shotroom/shared';
import { requestJson } from '../api/http';

/**
 * "2027-02-14": today in India (Asia/Kolkata), wherever the browser is. Every day the studio sees
 * (today, tomorrow, overdue, event days) is an IST calendar day.
 */
export function localToday(now = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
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
