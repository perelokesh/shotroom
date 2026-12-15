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
import { SessionEndedError } from '../photos/api';

/** An answer the server refused, with its words and status (404, 410…). */
export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call(path: string, init: RequestInit = {}, fetchApi: typeof fetch = fetch) {
  const response = await fetchApi(`/api${path}`, {
    ...init,
    headers: init.body ? { 'content-type': 'application/json', ...init.headers } : init.headers,
  });
  if (response.status === 401 && !path.startsWith('/public/')) throw new SessionEndedError();
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : 'Something went wrong. Try again.';
    throw new RequestError(message, response.status);
  }
  return response;
}

/** The full address a client opens. */
export function shareUrl(token: string, origin = window.location.origin): string {
  return `${origin}/s/${token}`;
}

export async function createShare(input: CreateShareRequest): Promise<ShareSummary> {
  const response = await call('/shares', { method: 'POST', body: JSON.stringify(input) });
  return createShareResponseSchema.parse(await response.json()).share;
}

export async function listShares(signal?: AbortSignal): Promise<ShareSummary[]> {
  const response = await call('/shares', { signal });
  return shareListResponseSchema.parse(await response.json()).items;
}

/** Changes when a link ends, or what its clients may download. */
export async function updateShare(id: string, change: UpdateShareRequest): Promise<ShareSummary> {
  const response = await call(`/shares/${id}`, { method: 'PATCH', body: JSON.stringify(change) });
  return updateShareResponseSchema.parse(await response.json()).share;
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
  await call(`/shares/${id}/revoke`, { method: 'POST' });
}

export async function fetchGallery(
  token: string,
  visitor: string,
  signal?: AbortSignal,
): Promise<GalleryResponse> {
  const response = await call(`/public/shares/${encodeURIComponent(token)}`, {
    signal,
    headers: { [VISITOR_HEADER]: visitor },
  });
  return galleryResponseSchema.parse(await response.json());
}

/** Puts or takes away this visitor's heart on one photo. */
export async function setLike(
  token: string,
  imageId: string,
  visitor: string,
  liked: boolean,
): Promise<boolean> {
  const response = await call(
    `/public/shares/${encodeURIComponent(token)}/photos/${imageId}/like`,
    { method: 'POST', body: JSON.stringify({ liked }), headers: { [VISITOR_HEADER]: visitor } },
  );
  return likeResponseSchema.parse(await response.json()).liked;
}

/** Tells the studio who this visitor is. */
export async function identify(
  token: string,
  visitor: string,
  details: IdentifyRequest,
): Promise<string> {
  const response = await call(`/public/shares/${encodeURIComponent(token)}/visitor`, {
    method: 'POST',
    body: JSON.stringify(details),
    headers: { [VISITOR_HEADER]: visitor },
  });
  return identifyResponseSchema.parse(await response.json()).name;
}

/** Who liked and downloaded what through one link. */
export async function fetchActivity(
  shareId: string,
  signal?: AbortSignal,
): Promise<ShareVisitor[]> {
  const response = await call(`/shares/${shareId}/activity`, { signal });
  return shareActivityResponseSchema.parse(await response.json()).visitors;
}

export async function fetchClients(signal?: AbortSignal): Promise<ClientSummary[]> {
  const response = await call('/clients', { signal });
  return clientListResponseSchema.parse(await response.json()).clients;
}

/** Asks once for a file. A copy that does not exist yet answers PREPARING. */
export type AskForDownload = (quality: DownloadQuality) => Promise<DownloadResponse>;

export function studioDownload(imageId: string, fetchApi?: typeof fetch): AskForDownload {
  return async (quality) =>
    downloadResponseSchema.parse(
      await (await call(`/images/${imageId}/download?quality=${quality}`, {}, fetchApi)).json(),
    );
}

export function clientDownload(
  token: string,
  imageId: string,
  fetchApi?: typeof fetch,
): AskForDownload {
  return async (quality) =>
    downloadResponseSchema.parse(
      await (
        await call(
          `/public/shares/${encodeURIComponent(token)}/photos/${imageId}/download?quality=${quality}`,
          // The visitor id lets the studio see who downloaded what, once the client gave a name.
          { headers: { [VISITOR_HEADER]: visitorId() } },
          fetchApi,
        )
      ).json(),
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
