import {
  DELETE_IMAGES_MAX,
  IMAGE_LOOKUP_MAX,
  MOVE_IMAGES_MAX,
  deleteImagesResponseSchema,
  moveImagesResponseSchema,
  imageListResponseSchema,
  restoreImagesResponseSchema,
  tagImagesResponseSchema,
  tagListResponseSchema,
  type ImageListResponse,
  type TagListResponse,
  type LibraryView,
} from '@shotroom/shared';
import { requestJson } from '../api/http';
import { inChunks } from './photos';

// Screens not yet on the shared helper (Stage 3) import the error from here.
export { SessionEndedError } from '../api/http';

/** Removes photos from the library, in steps of 500. Returns how many were deleted. */
export async function deletePhotos(
  imageIds: readonly string[],
  fetchApi: typeof fetch = fetch,
): Promise<number> {
  let deleted = 0;
  for (const chunk of inChunks(imageIds, DELETE_IMAGES_MAX)) {
    deleted += (
      await requestJson(deleteImagesResponseSchema, '/images/delete', {
        method: 'POST',
        body: { imageIds: chunk },
        fetchApi,
        fallback: 'The photos could not be deleted. Try again.',
      })
    ).deleted;
  }
  return deleted;
}

/** One page of the library for a filter. `cursor` is the page's start, from the page before. */
export async function fetchLibrary(
  view: LibraryView,
  cursor: string | null,
  signal?: AbortSignal,
  fetchApi: typeof fetch = fetch,
  tag: string | null = null,
  projectId: string | null = null,
  eventId: string | null = null,
): Promise<ImageListResponse> {
  const query = new URLSearchParams({ view });
  if (cursor) query.set('cursor', cursor);
  if (tag) query.set('tag', tag);
  if (projectId) query.set('projectId', projectId);
  if (eventId) query.set('eventId', eventId);
  return requestJson(imageListResponseSchema, `/images?${query}`, {
    signal,
    fetchApi,
    fallback: 'Could not load photos.',
  });
}

/** The latest state of a few photos (the ones the worker is still preparing). */
export async function lookupPhotos(
  imageIds: readonly string[],
  signal?: AbortSignal,
  fetchApi: typeof fetch = fetch,
): Promise<ImageListResponse> {
  const ids = imageIds.slice(0, IMAGE_LOOKUP_MAX).join(',');
  return requestJson(imageListResponseSchema, `/images?ids=${ids}`, {
    signal,
    fetchApi,
    fallback: 'Could not load photos.',
  });
}

/**
 * Moves photos to another project, in steps of 500. A photo in a live share link of its project
 * cannot move: the error then names the links. Returns how many moved.
 */
export async function movePhotos(
  imageIds: readonly string[],
  projectId: string,
  fetchApi: typeof fetch = fetch,
): Promise<number> {
  let moved = 0;
  for (const chunk of inChunks(imageIds, MOVE_IMAGES_MAX)) {
    moved += (
      await requestJson(moveImagesResponseSchema, '/images/move', {
        method: 'POST',
        body: { imageIds: chunk, projectId },
        fetchApi,
        fallback: 'The photos could not be moved. Try again.',
      })
    ).moved;
  }
  return moved;
}

/** Brings deleted photos back into the library. Returns how many came back. */
export async function restorePhotos(
  imageIds: readonly string[],
  fetchApi: typeof fetch = fetch,
): Promise<number> {
  let restored = 0;
  for (const chunk of inChunks(imageIds, DELETE_IMAGES_MAX)) {
    restored += (
      await requestJson(restoreImagesResponseSchema, '/images/restore', {
        method: 'POST',
        body: { imageIds: chunk },
        fetchApi,
        fallback: 'The photos could not be restored. Try again.',
      })
    ).restored;
  }
  return restored;
}

/** The studio's tags, with how many photos carry each. */
export async function fetchTags(fetchApi: typeof fetch = fetch): Promise<TagListResponse['tags']> {
  return (
    await requestJson(tagListResponseSchema, '/tags', {
      fetchApi,
      fallback: 'Could not load tags.',
    })
  ).tags;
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
    changed += (
      await requestJson(tagImagesResponseSchema, `/images/${action}`, {
        method: 'POST',
        body: { imageIds: chunk, name },
        fetchApi,
        fallback: 'The tag could not be saved. Try again.',
      })
    ).changed;
  }
  return changed;
}
