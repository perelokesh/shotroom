import type { ImageSummary, LibraryPhoto, UploadImageKind } from '@shotroom/shared';

/** Photos the worker still owes a preview. The page asks about just these until they are ready. */
export function pendingIds(photos: readonly ImageSummary[]): string[] {
  return photos
    .filter((photo) => photo.status === 'UPLOADED' && photo.previewState === 'PENDING')
    .map((photo) => photo.id);
}

/** Newest first, as the server sorts: by when the upload started, then by id. */
function isOlder(photo: LibraryPhoto, than: LibraryPhoto): boolean {
  return (
    photo.createdAt < than.createdAt || (photo.createdAt === than.createdAt && photo.id < than.id)
  );
}

/**
 * Puts a fresh first page in front of the pages already loaded: new photos appear at the top, and
 * the studio does not lose its place further down. Photos that moved out of this filter (deleted,
 * or now ready) disappear from the first page's range.
 */
export function withFreshFirstPage(
  fresh: { items: LibraryPhoto[]; nextCursor: string | null },
  loaded: { items: LibraryPhoto[]; nextCursor: string | null },
): { items: LibraryPhoto[]; nextCursor: string | null } {
  const last = fresh.items.at(-1);
  if (!fresh.nextCursor || !last) return fresh;
  const inFresh = new Set(fresh.items.map((photo) => photo.id));
  const older = loaded.items.filter((photo) => !inFresh.has(photo.id) && isOlder(photo, last));
  return older.length > 0
    ? { items: [...fresh.items, ...older], nextCursor: loaded.nextCursor }
    : fresh;
}

/** Swaps in newer copies of some photos, keeping the order. */
export function replacePhotos(
  photos: readonly LibraryPhoto[],
  updated: readonly LibraryPhoto[],
): LibraryPhoto[] {
  const byId = new Map(updated.map((photo) => [photo.id, photo]));
  return photos.map((photo) => byId.get(photo.id) ?? photo);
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
export function keepAddresses<T extends ImageSummary>(
  photos: T[],
  known: Map<string, KnownAddresses>,
  now: number,
): T[] {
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
  // This page is not sending it (that would be an upload tile): another tab is, or nobody is any more.
  if (photo.status === 'UPLOADING') return 'Not finished. Add the same file to continue';
  if (photo.status === 'FAILED') return 'Upload failed';
  if (photo.previewState === 'PENDING') return 'Preparing preview…';
  return 'No preview';
}

/** A file this page is sending right now, or has just sent. Rows of the database come later. */
export interface LocalUpload {
  id: number;
  name: string;
  bytes: number;
  kind: UploadImageKind | null;
  status: 'waiting' | 'uploading' | 'done' | 'failed';
  /** Bytes already sent. */
  loaded: number;
  /** The project the file goes into, chosen when it was added. It stays when the dialog closes. */
  project: { id: string; name: string };
  /** The event of that project it is filed under, when it was added on the event's page. */
  event?: { id: string; name: string } | null;
  /** Known once the API has created the upload. */
  imageId?: string;
  message?: string;
}

/** One square in the grid: a file being uploaded from this page, or a photo of the library. */
export type Tile =
  | { type: 'upload'; key: string; upload: LocalUpload }
  | { type: 'photo'; key: string; photo: LibraryPhoto };

/**
 * Puts this page's uploads first, then the library. A photo that is still being uploaded here is
 * shown once, as the upload. A finished upload turns into its photo as soon as the list has it.
 */
export function mergeTiles(
  uploads: readonly LocalUpload[],
  photos: readonly LibraryPhoto[],
): Tile[] {
  const listed = new Set(photos.map((photo) => photo.id));
  const shownAsUpload = new Set<string>();
  const tiles: Tile[] = [];
  for (const upload of uploads) {
    if (upload.status === 'done' && upload.imageId && listed.has(upload.imageId)) continue;
    if (upload.imageId) shownAsUpload.add(upload.imageId);
    tiles.push({ type: 'upload', key: `upload-${upload.id}`, upload });
  }
  for (const photo of photos) {
    if (!shownAsUpload.has(photo.id)) tiles.push({ type: 'photo', key: photo.id, photo });
  }
  return tiles;
}

export type TileGroup = 'ready' | 'processing' | 'attention';

/** Ready to look at, still on its way, or needs the studio to do something. */
export function tileGroup(tile: Tile): TileGroup {
  if (tile.type === 'upload') return tile.upload.status === 'failed' ? 'attention' : 'processing';
  const { photo } = tile;
  if (photo.status === 'FAILED' || photo.previewState === 'UNAVAILABLE') return 'attention';
  if (photo.status === 'UPLOADING' || photo.previewState === 'PENDING') return 'processing';
  return 'ready';
}

export function countGroups(tiles: readonly Tile[]): Record<TileGroup | 'all', number> {
  const counts = { all: tiles.length, ready: 0, processing: 0, attention: 0 };
  for (const tile of tiles) counts[tileGroup(tile)]++;
  return counts;
}

/**
 * Every photo of the library can be selected, including an upload nobody finished (deleting it frees
 * its space). A file this page is sending is cancelled from its own tile instead.
 */
export function isSelectable(tile: Tile): tile is Extract<Tile, { type: 'photo' }> {
  return tile.type === 'photo';
}

export interface UploadTotals {
  total: number;
  done: number;
  failed: number;
  /** Waiting or uploading. */
  active: number;
  /** 0 to 100, by bytes, over every file of this batch. */
  percent: number;
}

export function uploadTotals(uploads: readonly LocalUpload[]): UploadTotals {
  let bytes = 0;
  let sent = 0;
  const totals = { total: uploads.length, done: 0, failed: 0, active: 0, percent: 0 };
  for (const upload of uploads) {
    bytes += upload.bytes;
    sent += upload.status === 'done' ? upload.bytes : Math.min(upload.loaded, upload.bytes);
    if (upload.status === 'done') totals.done++;
    else if (upload.status === 'failed') totals.failed++;
    else totals.active++;
  }
  totals.percent = bytes > 0 ? Math.floor((sent / bytes) * 100) : 0;
  return totals;
}

/** What an upload's tile says. */
export function uploadMessage(upload: LocalUpload): string {
  switch (upload.status) {
    case 'waiting':
      return 'Waiting…';
    case 'uploading':
      return `Uploading… ${upload.bytes > 0 ? Math.floor((upload.loaded / upload.bytes) * 100) : 0}%`;
    case 'done':
      return 'Preparing preview…';
    case 'failed':
      return upload.message ?? 'The upload failed.';
  }
}

/** Splits a long list into pieces of at most `size`. */
export function inChunks<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size)
    chunks.push(items.slice(start, start + size));
  return chunks;
}
