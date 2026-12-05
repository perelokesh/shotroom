import { DELETE_IMAGES_MAX, deleteImagesResponseSchema } from '@shotroom/shared';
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
    if (response.status === 401) throw new SessionEndedError();
    if (!response.ok) throw new Error('The photos could not be deleted. Try again.');
    deleted += deleteImagesResponseSchema.parse(await response.json()).deleted;
  }
  return deleted;
}
