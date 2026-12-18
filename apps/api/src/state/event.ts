// Event.status: SCHEDULED -> CANCELLED, and nothing else. Upcoming, today and past are worked out
// from the days, in IST, never stored.
import type { EventStatus } from '@shotroom/shared';
import { IllegalMove } from './common';

export function moveEvent(from: EventStatus, to: EventStatus): EventStatus {
  if (from === to) return to;
  if (from === 'SCHEDULED' && to === 'CANCELLED') return to;
  throw new IllegalMove('A cancelled event stays cancelled. Add a new event instead.');
}

export type EventPhase = 'UNDATED' | 'UPCOMING' | 'TODAY' | 'PAST';

/** Where the event is in time, seen from `today` (an IST day). */
export function eventPhase(
  event: { dateFrom: string | null; dateTo: string | null },
  today: string,
): EventPhase {
  if (!event.dateFrom) return 'UNDATED';
  const last = event.dateTo ?? event.dateFrom;
  if (last < today) return 'PAST';
  if (event.dateFrom > today) return 'UPCOMING';
  return 'TODAY';
}
