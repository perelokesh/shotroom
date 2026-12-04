import type { ImageSummary } from '@shotroom/shared';

/** True while the worker still owes a preview to at least one uploaded photo. */
export function needsPolling(photos: readonly ImageSummary[]): boolean {
  return photos.some((photo) => photo.status === 'UPLOADED' && photo.previewState === 'PENDING');
}

/** The temporary addresses the browser was given for one photo, and when. */
export interface KnownAddresses {
  thumbnailUrl: string;
  previewUrl: string;
  at: number;
}

/** Addresses are valid for an hour. Reuse them for half of that, then ask for fresh ones. */
const REUSE_FOR_MS = 30 * 60 * 1000;

/**
 * Every time the list is loaded, each address is signed again and looks different, so a thumbnail that
 * was already shown would be downloaded again and flicker. This keeps the address a photo already had
 * for a while. `known` is remembered between calls (it is changed by this function).
 */
export function keepAddresses(
  photos: ImageSummary[],
  known: Map<string, KnownAddresses>,
  now: number,
): ImageSummary[] {
  const seen = new Set<string>();
  const result = photos.map((photo) => {
    if (!photo.thumbnailUrl || !photo.previewUrl) return photo;
    seen.add(photo.id);
    const earlier = known.get(photo.id);
    if (earlier && now - earlier.at < REUSE_FOR_MS) {
      return { ...photo, thumbnailUrl: earlier.thumbnailUrl, previewUrl: earlier.previewUrl };
    }
    known.set(photo.id, {
      thumbnailUrl: photo.thumbnailUrl,
      previewUrl: photo.previewUrl,
      at: now,
    });
    return photo;
  });
  for (const id of known.keys()) if (!seen.has(id)) known.delete(id);
  return result;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2024-03-09T14:05:06" becomes "9 Mar 2024, 14:05". The camera's clock is shown as it was written. */
export function formatTakenAt(takenAt: string | null): string | null {
  const match = takenAt?.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match;
  const name = MONTHS[Number(month) - 1];
  if (!name) return null;
  return `${Number(day)} ${name} ${year}, ${hour}:${minute}`;
}

/** "6000 × 4000", or null when the size is not known. */
export function formatDimensions(width: number | null, height: number | null): string | null {
  return width && height ? `${width} × ${height}` : null;
}

/** What a tile says when it has no picture to show yet (or ever). */
export function tileMessage(photo: ImageSummary): string | null {
  if (photo.previewState === 'READY') return null;
  if (photo.status === 'UPLOADING') return 'Uploading…';
  if (photo.status === 'FAILED') return 'Upload failed';
  if (photo.previewState === 'PENDING') return 'Preparing preview…';
  return 'No preview';
}
