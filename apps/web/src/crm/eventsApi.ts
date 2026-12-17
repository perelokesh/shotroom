import {
  createEventRequestSchema,
  eventResponseSchema,
  type CreateEventRequest,
  type ProjectEvent,
} from '@shotroom/shared';
import { call } from '../shares/api';

/** Adds an event to a project, with who shoots it. */
export async function createEvent(
  projectId: string,
  input: CreateEventRequest,
  fetchApi?: typeof fetch,
): Promise<ProjectEvent> {
  const body = createEventRequestSchema.parse(input);
  const response = await call(
    `/projects/${encodeURIComponent(projectId)}/events`,
    { method: 'POST', body: JSON.stringify(body) },
    fetchApi,
  );
  return eventResponseSchema.parse(await response.json()).event;
}
