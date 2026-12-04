import {
  createUploadResponseSchema,
  listPartsResponseSchema,
  signPartResponseSchema,
  type CreateUploadResponse,
  type UploadedPart,
} from '@shotroom/shared';

/** Sends one slice of a file to a signed address and returns the ETag storage answers with. */
export type PutPart = (
  url: string,
  body: Blob,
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

async function readJson(response: Response): Promise<unknown> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `The server answered ${response.status}.`;
    throw new Error(message);
  }
  return body;
}

/** Step 1: ask the API to start an upload. Nothing is sent to storage yet. */
export async function createUpload(
  file: File,
  fetchApi: typeof fetch = fetch,
): Promise<CreateUploadResponse> {
  const response = await fetchApi(`${API}/uploads`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ filename: file.name, bytes: file.size }),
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

  const existing = listPartsResponseSchema.parse(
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
    for (let attempt = 0; ; attempt++) {
      try {
        // A fresh address every try: an address that has expired would fail every retry.
        const { url } = signPartResponseSchema.parse(
          await readJson(
            await fetchApi(`${API}/uploads/${plan.imageId}/parts/${partNumber}/url`, { signal }),
          ),
        );
        const etag = await putPart(
          url,
          body,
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
export const putPartWithXhr: PutPart = (url, body, onProgress, signal) =>
  new Promise<string>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', url);
    request.upload.onprogress = (event) => onProgress(event.loaded);
    request.onload = () => {
      // Storage sends the ETag back in a header. The browser can only read it when
      // the bucket's CORS rules expose it (pnpm storage:setup does that).
      const etag = request.getResponseHeader('ETag');
      if (request.status >= 200 && request.status < 300 && etag) resolve(etag);
      else if (request.status >= 200 && request.status < 300)
        reject(new Error('Storage did not share the part checksum. Run "pnpm storage:setup".'));
      else reject(new Error(`Storage answered ${request.status}.`));
    };
    request.onerror = () => reject(new Error('The connection to storage was lost.'));
    request.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    signal.addEventListener('abort', () => request.abort(), { once: true });
    request.send(body);
  });
