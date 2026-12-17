import {
  SHARE_EXPIRY_CHOICES,
  createShareResponseSchema,
  downloadResponseSchema,
  VISITOR_HEADER,
  clientListResponseSchema,
  galleryResponseSchema,
  identifyResponseSchema,
  likeResponseSchema,
  shareActivityResponseSchema,
  shareListResponseSchema,
  updateShareResponseSchema,
  type CreateShareRequest,
  type DownloadQuality,
  type DownloadResponse,
  type ClientSummary,
  type GalleryResponse,
  type IdentifyRequest,
  type ShareSummary,
  type ShareVisitor,
  type UpdateShareRequest,
} from '@shotroom/shared';
import { visitorId } from '../gallery/visitor';
import { request, requestJson } from '../api/http';

// Screens not yet on the shared helper (Stage 3) import these from here.
export { RequestError, call } from '../api/http';

/**
 * Which gallery a client has open: its token, and the studio address it was opened under when that
 * came from the path (/g/{slug}/s/{token}). A studio's own host ({slug}.<domain>) needs no slug: the
 * API reads it from the Host header.
 */
export type GalleryKey = string | { token: string; slug?: string | null };

/** The API path of one gallery: /public/shares/{token}, or /public/g/{slug}/shares/{token}. */
export function galleryPath(key: GalleryKey): string {
  const { token, slug } = typeof key === 'string' ? { token: key, slug: null } : key;
  const base = slug ? `/public/g/${encodeURIComponent(slug)}` : '/public';
  return `${base}/shares/${encodeURIComponent(token)}`;
}

/** The full address a client opens. */
export function shareUrl(token: string, origin = window.location.origin): string {
  return `${origin}/s/${token}`;
}

export async function createShare(input: CreateShareRequest): Promise<ShareSummary> {
  return (await requestJson(createShareResponseSchema, '/shares', { method: 'POST', body: input }))
    .share;
}

export async function listShares(signal?: AbortSignal): Promise<ShareSummary[]> {
  return (await requestJson(shareListResponseSchema, '/shares', { signal })).items;
}

/** Changes when a link ends, or what its clients may download. */
export async function updateShare(id: string, change: UpdateShareRequest): Promise<ShareSummary> {
  return (
    await requestJson(updateShareResponseSchema, `/shares/${id}`, { method: 'PATCH', body: change })
  ).share;
}

/** The choices for how long a link works, as the select boxes show them. */
export const EXPIRY_CHOICES: { value: string; label: string }[] = [
  ...SHARE_EXPIRY_CHOICES.map((days) => ({ value: String(days), label: `${days} days` })),
  { value: 'never', label: 'No end date' },
];

/** The select box's value as a request field: days, or null for no end date. */
export function expiryDays(value: string): number | null {
  return value === 'never' ? null : Number(value);
}

export async function revokeShare(id: string): Promise<void> {
  await request(`/shares/${id}/revoke`, { method: 'POST' });
}

export async function fetchGallery(
  token: GalleryKey,
  visitor: string,
  signal?: AbortSignal,
): Promise<GalleryResponse> {
  return requestJson(galleryResponseSchema, galleryPath(token), {
    signal,
    headers: { [VISITOR_HEADER]: visitor },
  });
}

/** Puts or takes away this visitor's heart on one photo. */
export async function setLike(
  token: GalleryKey,
  imageId: string,
  visitor: string,
  liked: boolean,
): Promise<boolean> {
  const answer = await requestJson(
    likeResponseSchema,
    `${galleryPath(token)}/photos/${imageId}/like`,
    {
      method: 'POST',
      body: { liked },
      headers: { [VISITOR_HEADER]: visitor },
    },
  );
  return answer.liked;
}

/** Tells the studio who this visitor is. */
export async function identify(
  token: GalleryKey,
  visitor: string,
  details: IdentifyRequest,
): Promise<string> {
  const answer = await requestJson(identifyResponseSchema, `${galleryPath(token)}/visitor`, {
    method: 'POST',
    body: details,
    headers: { [VISITOR_HEADER]: visitor },
  });
  return answer.name;
}

/** Who liked and downloaded what through one link. */
export async function fetchActivity(
  shareId: string,
  signal?: AbortSignal,
): Promise<ShareVisitor[]> {
  return (await requestJson(shareActivityResponseSchema, `/shares/${shareId}/activity`, { signal }))
    .visitors;
}

export async function fetchClients(signal?: AbortSignal): Promise<ClientSummary[]> {
  return (await requestJson(clientListResponseSchema, '/clients', { signal })).clients;
}

/** Asks once for a file. A copy that does not exist yet answers PREPARING. */
export type AskForDownload = (quality: DownloadQuality) => Promise<DownloadResponse>;

export function studioDownload(imageId: string, fetchApi?: typeof fetch): AskForDownload {
  return (quality) =>
    requestJson(downloadResponseSchema, `/images/${imageId}/download?quality=${quality}`, {
      fetchApi,
    });
}

export function clientDownload(
  token: GalleryKey,
  imageId: string,
  fetchApi?: typeof fetch,
): AskForDownload {
  return (quality) =>
    requestJson(
      downloadResponseSchema,
      `${galleryPath(token)}/photos/${imageId}/download?quality=${quality}`,
      // The visitor id lets the studio see who downloaded what, once the client gave a name.
      { headers: { [VISITOR_HEADER]: visitorId() }, fetchApi },
    );
}

/**
 * Asks until the file is ready (a copy is made the first time), then returns where to get it.
 * Gives up after about two minutes, so a stuck copy never spins for ever.
 */
export async function whenReady(
  ask: AskForDownload,
  quality: DownloadQuality,
  options: { wait?: (ms: number) => Promise<void>; tries?: number; signal?: AbortSignal } = {},
): Promise<{ url: string; filename: string }> {
  const wait = options.wait ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const tries = options.tries ?? 60;
  for (let attempt = 0; attempt < tries; attempt++) {
    if (options.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const answer = await ask(quality);
    if (answer.status === 'READY') return { url: answer.url, filename: answer.filename };
    await wait(2000);
  }
  throw new Error('The copy is taking longer than usual. Try again in a minute.');
}

/** Starts the browser's own download. Storage sends the file as an attachment, so the page stays. */
export function saveFile(url: string) {
  const link = document.createElement('a');
  link.href = url;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
}

/** What each quality is called on screen. */
export const QUALITY_LABELS: Record<DownloadQuality, string> = {
  ORIGINAL: 'Original file',
  JPEG_COPY: 'Full-size JPEG',
  WEB_COPY: 'Web size',
};

/** "2027-01-04T10:00:00.000Z" becomes "4 Jan 2027", in the reader's own language. */
export function formatDay(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(iso));
}
