// Uploads one small file (under one 32 MiB part) through the API, the way the browser does.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { UPLOAD_PART_SIZE, type ImageSummary } from '@shotroom/shared';
import type { Client } from './signed-in-client';

async function json<T>(response: Response): Promise<T> {
  const body = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error(`${response.status} ${body.error ?? response.statusText}`);
  return body;
}

/** The MD5 of some bytes in base64: storage checks each part against it (Content-MD5). */
export const md5 = (bytes: Buffer | string) => createHash('md5').update(bytes).digest('base64');

/** Uploads the file into a project and returns the id of the new photo. */
export async function uploadSmallFile(
  client: Pick<Client, 'call'>,
  path: string,
  projectId: string,
  /**
   * batchId: the browser's random id for the batch the file is part of (the activity log).
   * eventId: an event of the project to file the photo under.
   */
  options: { batchId?: string; eventId?: string } = {},
): Promise<string> {
  const body = await readFile(path);
  if (body.length > UPLOAD_PART_SIZE) throw new Error(`${path} is too big for uploadSmallFile`);

  const plan = await json<{ imageId: string }>(
    await client.call('/uploads', {
      method: 'POST',
      body: JSON.stringify({
        projectId,
        ...(options.eventId ? { eventId: options.eventId } : {}),
        filename: basename(path),
        bytes: body.length,
      }),
    }),
  );
  const checksum = md5(body);
  const { url } = await json<{ url: string }>(
    await client.call(`/uploads/${plan.imageId}/parts/1/url?md5=${encodeURIComponent(checksum)}`),
  );
  const put = await fetch(url, { method: 'PUT', body, headers: { 'content-md5': checksum } });
  const etag = put.headers.get('etag');
  if (!put.ok || !etag) throw new Error(`storage refused the part: ${put.status}`);
  await json(
    await client.call(`/uploads/${plan.imageId}/complete`, {
      method: 'POST',
      body: JSON.stringify({
        parts: [{ partNumber: 1, etag }],
        ...(options.batchId ? { batchId: options.batchId } : {}),
      }),
    }),
  );
  return plan.imageId;
}

/** Waits until the worker has finished with a photo (its copies exist, or it said why not). */
export async function waitForWorker(
  client: Pick<Client, 'call'>,
  imageId: string,
  seconds = 90,
): Promise<ImageSummary> {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const list = await json<{ items: ImageSummary[] }>(await client.call('/images'));
    const item = list.items.find((candidate) => candidate.id === imageId);
    if (item && item.previewState !== 'PENDING') return item;
    if (Date.now() > deadline) {
      throw new Error(
        `The worker did not finish within ${seconds} seconds. Is it running? (pnpm dev starts it.)`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
