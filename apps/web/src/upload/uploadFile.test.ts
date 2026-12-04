import { describe, expect, it } from 'vitest';
import { UPLOAD_PART_SIZE } from '@shotroom/shared';
import { sendFile, type PutPart } from './uploadFile';

const MiB = 1024 * 1024;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** A pretend API: remembers what was completed and which parts storage already has. */
function fakeApi(options: { existing?: number[]; failSigning?: number } = {}) {
  const completed: { partNumber: number; etag: string }[][] = [];
  let signFailures = options.failSigning ?? 0;
  const fetchApi: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/parts') && !init?.method) {
      return json({
        parts: (options.existing ?? []).map((n) => ({ partNumber: n, etag: `"old${n}"`, size: 1 })),
      });
    }
    const sign = url.match(/\/parts\/(\d+)\/url$/);
    if (sign) {
      if (signFailures > 0) {
        signFailures--;
        return json({ error: 'try later' }, 502);
      }
      return json({ url: `http://storage.test/part/${sign[1]}` });
    }
    if (url.endsWith('/complete')) {
      completed.push(JSON.parse(String(init?.body)).parts);
      return json({ status: 'UPLOADED' });
    }
    return json({ error: 'unexpected ' + url }, 500);
  };
  return { fetchApi, completed };
}

const file = (bytes: number) => new File([new Uint8Array(bytes)], 'a.arw');
const plan = (bytes: number) => ({
  imageId: 'img-1',
  uploadId: 'up-1',
  partSize: UPLOAD_PART_SIZE,
  partCount: Math.ceil(bytes / UPLOAD_PART_SIZE),
});
const noWait = async () => {};

describe('sendFile', () => {
  it('sends every part and completes with the parts in order', async () => {
    const bytes = 70 * MiB;
    const { fetchApi, completed } = fakeApi();
    const sent: Record<string, number> = {};
    const putPart: PutPart = async (url, body) => {
      sent[url.split('/').pop()!] = body.size;
      return `"etag-${url.split('/').pop()}"`;
    };
    const progress: number[] = [];
    await sendFile(file(bytes), plan(bytes), {
      fetchApi,
      putPart,
      signal: new AbortController().signal,
      onProgress: (loaded) => progress.push(loaded),
    });
    expect(sent).toEqual({
      '1': UPLOAD_PART_SIZE,
      '2': UPLOAD_PART_SIZE,
      '3': bytes - 2 * UPLOAD_PART_SIZE,
    });
    expect(completed[0]).toEqual([
      { partNumber: 1, etag: '"etag-1"' },
      { partNumber: 2, etag: '"etag-2"' },
      { partNumber: 3, etag: '"etag-3"' },
    ]);
    expect(progress.at(-1)).toBe(bytes);
  });

  it('skips parts that storage already has, so an upload resumes', async () => {
    const bytes = 70 * MiB;
    const { fetchApi, completed } = fakeApi({ existing: [1, 2] });
    const sentParts: string[] = [];
    await sendFile(file(bytes), plan(bytes), {
      fetchApi,
      putPart: async (url) => {
        sentParts.push(url.split('/').pop()!);
        return '"new3"';
      },
      signal: new AbortController().signal,
      onProgress: () => {},
    });
    expect(sentParts).toEqual(['3']);
    expect(completed[0]?.map((p) => p.etag)).toEqual(['"old1"', '"old2"', '"new3"']);
  });

  it('retries a failing part with a new address, then succeeds', async () => {
    const { fetchApi, completed } = fakeApi({ failSigning: 2 });
    let attempts = 0;
    await sendFile(file(1000), plan(1000), {
      fetchApi,
      putPart: async () => {
        attempts++;
        return '"ok"';
      },
      signal: new AbortController().signal,
      onProgress: () => {},
      wait: noWait,
    });
    expect(attempts).toBe(1);
    expect(completed).toHaveLength(1);
  });

  it('gives up after the retries are used and does not complete', async () => {
    const { fetchApi, completed } = fakeApi();
    await expect(
      sendFile(file(1000), plan(1000), {
        fetchApi,
        putPart: async () => {
          throw new Error('connection lost');
        },
        signal: new AbortController().signal,
        onProgress: () => {},
        retries: 2,
        wait: noWait,
      }),
    ).rejects.toThrow('connection lost');
    expect(completed).toHaveLength(0);
  });

  it('stops when cancelled', async () => {
    const { fetchApi } = fakeApi();
    const controller = new AbortController();
    controller.abort();
    await expect(
      sendFile(file(1000), plan(1000), {
        fetchApi,
        putPart: async () => {
          throw new DOMException('Upload cancelled', 'AbortError');
        },
        signal: controller.signal,
        onProgress: () => {},
        wait: noWait,
      }),
    ).rejects.toThrow();
  });
});
