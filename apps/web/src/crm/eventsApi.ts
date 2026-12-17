import {
  createEventRequestSchema,
  doubleBookingResponseSchema,
  eventResponseSchema,
  type CreateEventRequest,
  type DoubleBookingResponse,
  type ProjectEvent,
} from '@shotroom/shared';
import { RequestError, requestJson } from '../api/http';

/**
 * Adds an event to a project, with who shoots it. A double booking is refused with a RequestError
 * whose answer lists the clashes (see doubleBookingOf).
 */
export async function createEvent(
  projectId: string,
  input: CreateEventRequest,
  fetchApi?: typeof fetch,
): Promise<ProjectEvent> {
  const answer = await requestJson(
    eventResponseSchema,
    `/projects/${encodeURIComponent(projectId)}/events`,
    {
      method: 'POST',
      body: createEventRequestSchema.parse(input),
      fetchApi,
      fallback: 'The event could not be saved.',
    },
  );
  return answer.event;
}

/** The clashes in a refusal for double booking, or null when the failure was something else. */
export function doubleBookingOf(failure: unknown): DoubleBookingResponse | null {
  if (!(failure instanceof RequestError) || failure.status !== 409) return null;
  const parsed = doubleBookingResponseSchema.safeParse(failure.answer);
  return parsed.success ? parsed.data : null;
}
