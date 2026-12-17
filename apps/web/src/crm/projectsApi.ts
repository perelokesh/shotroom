import {
  SHARE_MAX_PHOTOS,
  type Project,
  imageListResponseSchema,
  projectListResponseSchema,
  projectResponseSchema,
  type ProjectDetail,
  type ProjectListResponse,
  type ProjectStatus,
} from '@shotroom/shared';
import { call } from '../shares/api';

export async function listProjects(
  options: { status?: ProjectStatus | null; cursor?: string | null; signal?: AbortSignal } = {},
  fetchApi?: typeof fetch,
): Promise<ProjectListResponse> {
  const query = new URLSearchParams();
  if (options.status) query.set('status', options.status);
  if (options.cursor) query.set('cursor', options.cursor);
  const suffix = query.size > 0 ? `?${query}` : '';
  const response = await call(`/projects${suffix}`, { signal: options.signal }, fetchApi);
  return projectListResponseSchema.parse(await response.json());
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
  const response = await call(`/projects/${encodeURIComponent(id)}`, { signal }, fetchApi);
  return projectResponseSchema.parse(await response.json()).project;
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
    const response = await call(`/images?${query}`, { signal }, fetchApi);
    const page = imageListResponseSchema.parse(await response.json());
    ids.push(...page.items.map((item) => item.id));
    cursor = page.nextCursor;
  } while (cursor && ids.length < SHARE_MAX_PHOTOS);
  return ids.slice(0, SHARE_MAX_PHOTOS);
}
