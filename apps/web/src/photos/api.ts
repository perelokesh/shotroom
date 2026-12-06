import {
  DELETE_IMAGES_MAX,
  IMAGE_LOOKUP_MAX,
  deleteImagesResponseSchema,
  imageListResponseSchema,
  restoreImagesResponseSchema,
  tagImagesResponseSchema,
  tagListResponseSchema,
  type ImageListResponse,
  type TagListResponse,
  type LibraryView,
} from '@shotroom/shared';
import { inChunks } from './photos';

/** The login ended while the page was open. */
export class SessionEndedError extends Error {
  constructor() {
    super('Your sign-in has ended.');
  }
}

/** Removes photos from the library, in steps of 500. Returns how many were deleted. */
export async function deletePhotos(
  imageIds: readonly string[],
  fetchApi: typeof fetch = fetch,
): Promise<number> {
  let deleted = 0;
  for (const chunk of inChunks(imageIds, DELETE_IMAGES_MAX)) {
    const response = await fetchApi('/api/images/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ imageIds: chunk }),
    });
    deleted += deleteImagesResponseSchema.parse(
      await readJson(response, 'The photos could not be deleted. Try again.'),
    ).deleted;
  }
  return deleted;
}

async function readJson(response: Response, fallback: string): Promise<unknown> {
  if (response.status === 401) throw new SessionEndedError();
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      body && typeof body === 'object' && 'error' in body ? String(body.error) : fallback,
    );
  }
  return body;
}

/** One page of the library for a filter. `cursor` is the page's start, from the page before. */
export async function fetchLibrary(
  view: LibraryView,
  cursor: string | null,
  signal?: AbortSignal,
  fetchApi: typeof fetch = fetch,
  tag: string | null = null,
): Promise<ImageListResponse> {
  const query = new URLSearchParams({ view });
  if (cursor) query.set('cursor', cursor);
  if (tag) query.set('tag', tag);
  const response = await fetchApi(`/api/images?${query}`, { signal });
  return imageListResponseSchema.parse(await readJson(response, 'Could not load photos.'));
}

/** The latest state of a few photos (the ones the worker is still preparing). */
export async function lookupPhotos(
  imageIds: readonly string[],
  signal?: AbortSignal,
  fetchApi: typeof fetch = fetch,
): Promise<ImageListResponse> {
  const ids = imageIds.slice(0, IMAGE_LOOKUP_MAX).join(',');
  const response = await fetchApi(`/api/images?ids=${ids}`, { signal });
  return imageListResponseSchema.parse(await readJson(response, 'Could not load photos.'));
}

/** Brings deleted photos back into the library. Returns how many came back. */
export async function restorePhotos(
  imageIds: readonly string[],
  fetchApi: typeof fetch = fetch,
): Promise<number> {
  let restored = 0;
  for (const chunk of inChunks(imageIds, DELETE_IMAGES_MAX)) {
    const response = await fetchApi('/api/images/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ imageIds: chunk }),
    });
    restored += restoreImagesResponseSchema.parse(
      await readJson(response, 'The photos could not be restored. Try again.'),
    ).restored;
  }
  return restored;
}

/** The studio's tags, with how many photos carry each. */
export async function fetchTags(fetchApi: typeof fetch = fetch): Promise<TagListResponse['tags']> {
  const response = await fetchApi('/api/tags');
  return tagListResponseSchema.parse(await readJson(response, 'Could not load tags.')).tags;
}

/** Puts a tag on photos (`untag`: takes it off), in steps of 500. Returns how many changed. */
export async function changeTag(
  action: 'tag' | 'untag',
  imageIds: readonly string[],
  name: string,
  fetchApi: typeof fetch = fetch,
): Promise<number> {
  let changed = 0;
  for (const chunk of inChunks(imageIds, DELETE_IMAGES_MAX)) {
    const response = await fetchApi(`/api/images/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ imageIds: chunk, name }),
    });
    changed += tagImagesResponseSchema.parse(
      await readJson(response, 'The tag could not be saved. Try again.'),
    ).changed;
  }
  return changed;
}
