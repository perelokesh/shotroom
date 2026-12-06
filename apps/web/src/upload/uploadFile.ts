import SparkMD5 from 'spark-md5';
import {
  createUploadResponseSchema,
  UPLOAD_PART_SIZE,
  listPartsResponseSchema,
  signPartResponseSchema,
  type CreateUploadResponse,
  type UploadedPart,
} from '@shotroom/shared';

/**
 * Sends one slice of a file to a signed address, with its MD5 as Content-MD5, and returns the ETag
 * storage answers with.
 */
export type PutPart = (
  url: string,
  body: Blob,
  md5: string,
  onProgress: (loadedBytes: number) => void,
  signal: AbortSignal,
) => Promise<string>;

export interface UploadHooks {
  /** Bytes of the file that are safely stored or on their way. */
  onProgress: (loadedBytes: number, totalBytes: number) => void;
  signal: AbortSignal;
  /** Replaceable in tests. The default uses XMLHttpRequest because fetch cannot report upload progress. */
  putPart?: PutPart;
  /** Replaceable in tests. */
  fetchApi?: typeof fetch;
  /** Parts sent at the same time. */
  concurrency?: number;
  /** How many times one part is retried before the upload is reported as failed. */
  retries?: number;
  /** Waits between retries. Replaceable in tests. */
  wait?: (ms: number) => Promise<void>;
}

const API = '/api';

/** The API refused a step of the upload. `status` tells a stale plan (404, 409) from other trouble. */
export class UploadRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function readJson(response: Response): Promise<unknown> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `The server answered ${response.status}.`;
    throw new UploadRequestError(message, response.status);
  }
  return body;
}

/**
 * The MD5 of a slice, in base64, as storage expects it in Content-MD5. Storage checks every part
 * against it, so a part damaged on the way is refused instead of stored.
 */
export async function md5Of(blob: Blob): Promise<string> {
  const raw = SparkMD5.ArrayBuffer.hash(await blob.arrayBuffer(), true);
  return btoa(raw);
}

/**
 * Step 1: ask the API to start an upload. Nothing is sent to storage yet. For a file that fits in one
 * part, its checksum goes along and the answer already holds the address to send it to.
 */
export async function createUpload(
  file: File,
  fetchApi: typeof fetch = fetch,
): Promise<CreateUploadResponse> {
  const firstPartMd5 = file.size <= UPLOAD_PART_SIZE ? await md5Of(file) : undefined;
  const response = await fetchApi(`${API}/uploads`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ filename: file.name, bytes: file.size, firstPartMd5 }),
  });
  return createUploadResponseSchema.parse(await readJson(response));
}

/** Cancels an upload and frees the space it used. */
export async function cancelUpload(imageId: string, fetchApi: typeof fetch = fetch): Promise<void> {
  await fetchApi(`${API}/uploads/${imageId}`, { method: 'DELETE' }).catch(() => {});
}

/**
 * Step 2: send every part that storage does not have yet, then complete the upload.
 * It is safe to call again after a failure or after closing the page: it asks storage
 * which parts already exist and only sends the rest.
 */
export async function sendFile(
  file: File,
  plan: CreateUploadResponse,
  hooks: UploadHooks,
): Promise<void> {
  const fetchApi = hooks.fetchApi ?? fetch;
  const putPart = hooks.putPart ?? putPartWithXhr;
  const concurrency = hooks.concurrency ?? 3;
  const retries = hooks.retries ?? 3;
  const wait =
    hooks.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const { signal } = hooks;

  // A plan that came with its part address was just made: storage has nothing yet, no need to ask.
  let firstPartUrl = plan.firstPartUrl;
  const existing = firstPartUrl
    ? { parts: [] }
    : listPartsResponseSchema.parse(
        await readJson(await fetchApi(`${API}/uploads/${plan.imageId}/parts`, { signal })),
      );
  const done = new Map<number, string>(existing.parts.map((part) => [part.partNumber, part.etag]));

  const sizeOfPart = (partNumber: number) =>
    Math.min(plan.partSize, file.size - (partNumber - 1) * plan.partSize);
  const inFlight = new Map<number, number>();
  const report = () => {
    let loaded = 0;
    for (const partNumber of done.keys()) loaded += sizeOfPart(partNumber);
    for (const bytes of inFlight.values()) loaded += bytes;
    hooks.onProgress(Math.min(loaded, file.size), file.size);
  };
  report();

  async function sendPart(partNumber: number) {
    const start = (partNumber - 1) * plan.partSize;
    const body = file.slice(start, start + sizeOfPart(partNumber));
    const md5 = await md5Of(body);
    for (let attempt = 0; ; attempt++) {
      try {
        // A fresh address every try (an address that has expired would fail every retry), except
        // the one that came with a new plan.
        const given = partNumber === 1 && attempt === 0 ? firstPartUrl : undefined;
        firstPartUrl = undefined;
        const url =
          given ??
          signPartResponseSchema.parse(
            await readJson(
              await fetchApi(
                `${API}/uploads/${plan.imageId}/parts/${partNumber}/url?md5=${encodeURIComponent(md5)}`,
                { signal },
              ),
            ),
          ).url;
        const etag = await putPart(
          url,
          body,
          md5,
          (loaded) => {
            inFlight.set(partNumber, loaded);
            report();
          },
          signal,
        );
        inFlight.delete(partNumber);
        done.set(partNumber, etag);
        report();
        return;
      } catch (error) {
        inFlight.delete(partNumber);
        report();
        if (signal.aborted || attempt >= retries) throw error;
        await wait(500 * 2 ** attempt);
      }
    }
  }

  const missing: number[] = [];
  for (let n = 1; n <= plan.partCount; n++) if (!done.has(n)) missing.push(n);

  // A small pool: `concurrency` workers take the next missing part until none are left.
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, missing.length) }, async () => {
    while (next < missing.length) {
      const partNumber = missing[next++];
      if (partNumber !== undefined) await sendPart(partNumber);
    }
  });
  await Promise.all(workers);

  const parts: UploadedPart[] = [...done.entries()]
    .sort(([a], [b]) => a - b)
    .map(([partNumber, etag]) => ({ partNumber, etag }));
  await readJson(
    await fetchApi(`${API}/uploads/${plan.imageId}/complete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ parts }),
      signal,
    }),
  );
}

/** Sends a slice with XMLHttpRequest so the browser can tell us how far it got. */
export const putPartWithXhr: PutPart = (url, body, md5, onProgress, signal) =>
  new Promise<string>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    request.setRequestHeader('Content-MD5', md5);
    request.upload.onprogress = (event) => onProgress(event.loaded);
    request.onload = () => {
      // Storage sends the ETag back in a header. The browser can only read it when
      // the bucket's CORS rules expose it (pnpm storage:setup does that).
      const etag = request.getResponseHeader('ETag');
      if (request.status >= 200 && request.status < 300 && etag) resolve(etag);
      else if (request.status >= 200 && request.status < 300)
        reject(new Error('Storage did not share the part checksum. Run "pnpm storage:setup".'));
      else if (request.status === 400 && request.responseText.includes('BadDigest'))
        reject(new Error('Part of the file was damaged on the way. Try again'));
      else reject(new Error(`Storage answered ${request.status}`));
    };
    request.onerror = () => reject(new Error('The connection to storage was lost.'));
    request.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    signal.addEventListener('abort', () => request.abort(), { once: true });
    request.send(body);
  });
