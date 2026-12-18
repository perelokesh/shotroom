import {
  SHARE_MAX_PHOTOS,
  createProjectRequestSchema,
  deliveryRequestSchema,
  imageListResponseSchema,
  projectListResponseSchema,
  projectResponseSchema,
  putInstalmentsRequestSchema,
  updateProjectRequestSchema,
  type CreateProjectRequest,
  type DeliveryRequest,
  type DeliveryStatus,
  type Project,
  type ProjectDetail,
  type ProjectListResponse,
  type ProjectStatus,
  type PutInstalmentsRequest,
  type UpdateProjectRequest,
} from '@shotroom/shared';
import { request, requestJson } from '../api/http';

export interface ProjectFilter {
  status?: ProjectStatus | null;
  deliveryStatus?: DeliveryStatus | null;
  clientId?: string | null;
  /** Wedding date from and to, both days counted. */
  from?: string | null;
  to?: string | null;
}

export async function listProjects(
  options: ProjectFilter & { cursor?: string | null; signal?: AbortSignal } = {},
  fetchApi?: typeof fetch,
): Promise<ProjectListResponse> {
  const query = new URLSearchParams();
  for (const field of ['status', 'deliveryStatus', 'clientId', 'from', 'to'] as const) {
    const value = options[field];
    if (value) query.set(field, value);
  }
  if (options.cursor) query.set('cursor', options.cursor);
  const suffix = query.size > 0 ? `?${query}` : '';
  return requestJson(projectListResponseSchema, `/projects${suffix}`, {
    signal: options.signal,
    fetchApi,
    fallback: 'Could not load the projects.',
  });
}

/** How many projects a picker lists: every project of a studio, in practice. */
const PICKER_MAX = 500;

/** The studio's projects, newest first, for choosing one (uploads, moves, the library filter). */
export async function listAllProjects(signal?: AbortSignal, fetchApi?: typeof fetch) {
  const projects: Project[] = [];
  let cursor: string | null = null;
  do {
    const page: ProjectListResponse = await listProjects({ cursor, signal }, fetchApi);
    projects.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor && projects.length < PICKER_MAX);
  return projects;
}

/** A project with its client and its events. */
export async function getProject(
  id: string,
  signal?: AbortSignal,
  fetchApi?: typeof fetch,
): Promise<ProjectDetail> {
  const answer = await requestJson(projectResponseSchema, `/projects/${encodeURIComponent(id)}`, {
    signal,
    fetchApi,
    fallback: 'Could not load the project.',
  });
  return answer.project;
}

/** The ids of the project's photos, up to what one link can hold. */
export async function projectPhotoIds(
  projectId: string,
  signal?: AbortSignal,
  fetchApi?: typeof fetch,
): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ view: 'all', projectId });
    if (cursor) query.set('cursor', cursor);
    const page = await requestJson(imageListResponseSchema, `/images?${query}`, {
      signal,
      fetchApi,
      fallback: "Could not load the project's photos.",
    });
    ids.push(...page.items.map((item) => item.id));
    cursor = page.nextCursor;
  } while (cursor && ids.length < SHARE_MAX_PHOTOS);
  return ids.slice(0, SHARE_MAX_PHOTOS);
}

const projectPath = (id: string) => `/projects/${encodeURIComponent(id)}`;

/** Changes a project's details, with the version read. COMPLETED completes it (owner, delivered). */
export async function updateProject(
  id: string,
  change: UpdateProjectRequest,
  fetchApi?: typeof fetch,
): Promise<ProjectDetail> {
  const answer = await requestJson(projectResponseSchema, projectPath(id), {
    method: 'PATCH',
    body: updateProjectRequestSchema.parse(change),
    fetchApi,
    fallback: 'The project could not be changed.',
  });
  return answer.project;
}

/** Marks the photos delivered, or (the owner, with a reason) moves the delivery back. */
export async function setDelivery(
  id: string,
  change: DeliveryRequest,
  fetchApi?: typeof fetch,
): Promise<ProjectDetail> {
  const answer = await requestJson(projectResponseSchema, `${projectPath(id)}/delivery`, {
    method: 'PATCH',
    body: deliveryRequestSchema.parse(change),
    fetchApi,
    fallback: 'The delivery could not be changed.',
  });
  return answer.project;
}

/** Replaces the instalment plan (and the total), while nothing is paid. */
export async function putInstalments(
  id: string,
  plan: PutInstalmentsRequest,
  idempotencyKey?: string,
  fetchApi?: typeof fetch,
): Promise<ProjectDetail> {
  const answer = await requestJson(projectResponseSchema, `${projectPath(id)}/instalments`, {
    method: 'PUT',
    body: putInstalmentsRequestSchema.parse(plan),
    headers: idempotencyKey ? { 'idempotency-key': idempotencyKey } : {},
    fetchApi,
    fallback: 'The instalment plan could not be saved.',
  });
  return answer.project;
}

/** A project without an enquiry, for a client of the studio (New project, from Clients). */
export async function createProject(
  input: CreateProjectRequest,
  idempotencyKey?: string,
  fetchApi?: typeof fetch,
): Promise<ProjectDetail> {
  const answer = await requestJson(projectResponseSchema, '/projects', {
    method: 'POST',
    body: createProjectRequestSchema.parse(input),
    headers: idempotencyKey ? { 'idempotency-key': idempotencyKey } : {},
    fetchApi,
    fallback: 'The project could not be made.',
  });
  return answer.project;
}

/**
 * Deletes a project (owner only). The server refuses one that still has photos (409, with how
 * many); that refusal comes back as a RequestError with its sentence.
 */
export async function deleteProject(id: string, fetchApi?: typeof fetch): Promise<void> {
  await request(projectPath(id), {
    method: 'DELETE',
    fetchApi,
    fallback: 'The project could not be deleted.',
  });
}
