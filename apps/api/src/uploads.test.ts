import { randomUUID } from 'node:crypto';
import { UPLOAD_PART_SIZE } from '@shotroom/shared';
import type { PartInfo, UploadStorage } from '@shotroom/storage';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import type { ImageRepo, ImageRow, UploadRecord } from './images';
import type { JobQueue } from './jobs';
import { fakeAccounts } from './test-doubles';

const env = { NODE_ENV: 'test' as const, WEB_ORIGIN: 'http://localhost:5173' };
const ok = async () => {};

/** A database kept in memory. */
function memoryRepo() {
  const images = new Map<
    string,
    UploadRecord & {
      filename: string;
      createdAt: Date;
      deleted: boolean;
      worker: Partial<ImageRow>;
    }
  >();
  const repo: ImageRepo = {
    createImage: async ({ companyId, originalFilename, kind }) => {
      const imageId = randomUUID();
      images.set(imageId, {
        imageId,
        companyId,
        kind,
        status: 'UPLOADING',
        storageKey: '',
        uploadId: null,
        bytes: 0,
        filename: originalFilename,
        createdAt: new Date(),
        deleted: false,
        worker: {},
      });
      return imageId;
    },
    attachOriginal: async ({ imageId, storageKey, bytes, uploadId }) => {
      const image = images.get(imageId)!;
      Object.assign(image, { storageKey, bytes, uploadId });
    },
    findUpload: async (companyId, imageId) => {
      const image = images.get(imageId);
      return image && image.companyId === companyId && !image.deleted ? image : null;
    },
    finishUpload: async (imageId, status) => {
      Object.assign(images.get(imageId)!, { status, uploadId: null });
    },
    list: async (companyId): Promise<ImageRow[]> =>
      [...images.values()]
        .filter((image) => image.companyId === companyId && !image.deleted)
        .map((image) => ({
          id: image.imageId,
          originalFilename: image.filename,
          kind: image.kind,
          status: image.status,
          bytes: image.bytes,
          createdAt: image.createdAt,
          width: null,
          height: null,
          takenAt: null,
          sha256: null,
          processedAt: null,
          processingError: null,
          thumbnailKey: null,
          previewKey: null,
          ...image.worker,
        })),
    deleteImages: async (companyId, imageIds) => {
      let count = 0;
      for (const id of imageIds) {
        const image = images.get(id);
        if (!image || image.companyId !== companyId || image.deleted) continue;
        if (image.status === 'UPLOADING') continue;
        image.deleted = true;
        count++;
      }
      return count;
    },
  };
  return { repo, images };
}

/** Storage that remembers calls instead of talking to S3. */
function fakeStorage(overrides: Partial<UploadStorage> = {}) {
  const calls: string[] = [];
  const storage: UploadStorage = {
    create: async (key) => {
      calls.push(`create ${key}`);
      return 'upload-1';
    },
    signPart: async (key, uploadId, partNumber) =>
      `http://storage.test/${key}?part=${partNumber}&u=${uploadId}`,
    listParts: async (): Promise<PartInfo[]> => [{ partNumber: 1, etag: '"a"', size: 10 }],
    complete: async () => {
      calls.push('complete');
    },
    abort: async () => {
      calls.push('abort');
    },
    size: async () => 1000,
    signDownload: async (key) => `http://storage.test/${key}?download=1`,
    ...overrides,
  };
  return { storage, calls };
}

/** A queue that remembers which photos were handed to the worker. */
function fakeJobs(overrides: Partial<JobQueue> = {}) {
  const queued: string[] = [];
  const jobs: JobQueue = {
    processImage: async (imageId) => {
      queued.push(imageId);
    },
    ...overrides,
  };
  return { jobs, queued };
}

let app: ReturnType<typeof buildApp>;
afterEach(async () => {
  await app.close();
});

function setup(options: { storage?: Partial<UploadStorage>; jobs?: Partial<JobQueue> } = {}) {
  const { repo, images } = memoryRepo();
  const { storage, calls } = fakeStorage(options.storage);
  const { jobs, queued } = fakeJobs(options.jobs);
  const { accounts } = fakeAccounts();
  app = buildApp({
    env,
    checkDatabase: ok,
    checkStorage: ok,
    accounts,
    uploads: { repo, storage, jobs },
  });
  return { images, calls, queued };
}

/** Sends a request as a signed-in user (alice by default), or with no login when `user` is null. */
function send(
  options: { method: 'GET' | 'POST' | 'DELETE'; url: string; payload?: object },
  user: string | null = 'alice',
) {
  return app.inject({ ...options, headers: user ? { 'x-test-user': user } : {} });
}

async function start(filename = 'IMG_0001.JPG', bytes = 1000) {
  const response = await send({
    method: 'POST',
    url: '/uploads',
    payload: { filename, bytes },
  });
  return {
    response,
    body: response.json() as { imageId: string; uploadId: string; partCount: number },
  };
}

describe('POST /uploads', () => {
  it('starts an upload for a JPEG and returns the plan', async () => {
    const { calls } = setup();
    const { response, body } = await start('IMG_0001.JPG', 1000);
    expect(response.statusCode).toBe(200);
    expect(body).toMatchObject({ uploadId: 'upload-1', partSize: UPLOAD_PART_SIZE, partCount: 1 });
    expect(calls[0]).toMatch(/^create c\/studio-alice\/i\/.+\/original\.jpg$/);
  });

  it('uses several parts for a big RAW file', async () => {
    setup();
    const { body } = await start('DSC00042.ARW', 100 * 1024 * 1024);
    expect(body.partCount).toBe(4);
  });

  it('rejects HEIC and other files with a clear message', async () => {
    const { images } = setup();
    const { response } = await start('IMG_0001.HEIC');
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toContain('not supported yet');
    expect(images.size).toBe(0);
  });

  it('rejects an empty or oversized request', async () => {
    setup();
    expect((await start('a.jpg', 0)).response.statusCode).toBe(400);
    expect((await start('a.jpg', 2 * 1024 * 1024 * 1024)).response.statusCode).toBe(400);
  });

  it('refuses people who are not signed in', async () => {
    const { images } = setup();
    const response = await send(
      { method: 'POST', url: '/uploads', payload: { filename: 'a.jpg', bytes: 10 } },
      null,
    );
    expect(response.statusCode).toBe(401);
    expect(images.size).toBe(0);
  });

  it('asks a signed-in person without a studio to create one first', async () => {
    const { images } = setup();
    const response = await send(
      { method: 'POST', url: '/uploads', payload: { filename: 'a.jpg', bytes: 10 } },
      'carol',
    );
    expect(response.statusCode).toBe(403);
    expect(response.json().error).toContain('Create your studio');
    expect(images.size).toBe(0);
  });

  it('throws the upload away in storage when it cannot be recorded', async () => {
    const { repo, images } = memoryRepo();
    repo.attachOriginal = async () => {
      throw new Error('database down');
    };
    const { storage, calls } = fakeStorage();
    app = buildApp({
      env,
      checkDatabase: ok,
      checkStorage: ok,
      accounts: fakeAccounts().accounts,
      uploads: { repo, storage, jobs: fakeJobs().jobs },
    });
    const { response } = await start();
    expect(response.statusCode).toBe(502);
    expect([...images.values()][0]?.status).toBe('FAILED');
    expect(calls).toContain('abort');
  });

  it('marks the image failed when storage is down', async () => {
    const { images } = setup({
      storage: {
        create: async () => {
          throw new Error('connection refused');
        },
      },
    });
    const { response } = await start();
    expect(response.statusCode).toBe(502);
    expect([...images.values()][0]?.status).toBe('FAILED');
  });
});

describe('signing and listing parts', () => {
  it('signs a part that belongs to the file', async () => {
    setup();
    const { body } = await start();
    const response = await send({
      method: 'GET',
      url: `/uploads/${body.imageId}/parts/1/url`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().url).toContain('part=1');
  });

  it('refuses a part number outside the file', async () => {
    setup();
    const { body } = await start('a.jpg', 1000);
    const response = await send({
      method: 'GET',
      url: `/uploads/${body.imageId}/parts/2/url`,
    });
    expect(response.statusCode).toBe(400);
  });

  it('lists the parts storage already has, so an upload can continue', async () => {
    setup();
    const { body } = await start();
    const response = await send({ method: 'GET', url: `/uploads/${body.imageId}/parts` });
    expect(response.json()).toEqual({ parts: [{ partNumber: 1, etag: '"a"', size: 10 }] });
  });

  it('answers 404 for an unknown or malformed id', async () => {
    setup();
    expect((await send({ method: 'GET', url: '/uploads/nope/parts' })).statusCode).toBe(404);
    expect((await send({ method: 'GET', url: `/uploads/${randomUUID()}/parts` })).statusCode).toBe(
      404,
    );
  });
});

describe('POST /uploads/:id/complete', () => {
  const parts = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ partNumber: i + 1, etag: `"e${i + 1}"` }));

  it('completes when every part is present and the size matches', async () => {
    const { images, calls } = setup();
    const { body } = await start('a.jpg', 1000);
    const response = await send({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: parts(1) },
    });
    expect(response.statusCode).toBe(200);
    expect(images.get(body.imageId)?.status).toBe('UPLOADED');
    expect(calls).toContain('complete');
  });

  it('hands the finished photo to the worker, once', async () => {
    const { queued } = setup();
    const { body } = await start('a.jpg', 1000);
    await send({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: parts(1) },
    });
    expect(queued).toEqual([body.imageId]);
  });

  it('still completes the upload when the queue is down (the worker finds the photo later)', async () => {
    const { images } = setup({
      jobs: {
        processImage: async () => {
          throw new Error('queue down');
        },
      },
    });
    const { body } = await start('a.jpg', 1000);
    const response = await send({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: parts(1) },
    });
    expect(response.statusCode).toBe(200);
    expect(images.get(body.imageId)?.status).toBe('UPLOADED');
  });

  it('does not queue a photo whose upload failed', async () => {
    const { queued } = setup({ storage: { size: async () => 999 } });
    const { body } = await start('a.jpg', 1000);
    await send({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: parts(1) },
    });
    expect(queued).toEqual([]);
  });

  it('refuses when parts are missing or repeated', async () => {
    setup();
    const { body } = await start('a.arw', 100 * 1024 * 1024);
    const missing = await send({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: parts(3) },
    });
    expect(missing.statusCode).toBe(400);
    const repeated = await send({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: [...parts(3), { partNumber: 3, etag: '"x"' }] },
    });
    expect(repeated.statusCode).toBe(400);
  });

  it('marks the image failed when the stored size is wrong', async () => {
    const { images } = setup({ storage: { size: async () => 999 } });
    const { body } = await start('a.jpg', 1000);
    const response = await send({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: parts(1) },
    });
    expect(response.statusCode).toBe(422);
    expect(images.get(body.imageId)?.status).toBe('FAILED');
  });

  it('does not let a finished upload be completed twice', async () => {
    setup();
    const { body } = await start('a.jpg', 1000);
    const url = `/uploads/${body.imageId}/complete`;
    await send({ method: 'POST', url, payload: { parts: parts(1) } });
    const again = await send({ method: 'POST', url, payload: { parts: parts(1) } });
    expect(again.statusCode).toBe(409);
  });
});

describe('DELETE /uploads/:id and GET /images', () => {
  it('cancels an upload in storage and marks it failed', async () => {
    const { images, calls } = setup();
    const { body } = await start();
    const response = await send({ method: 'DELETE', url: `/uploads/${body.imageId}` });
    expect(response.statusCode).toBe(204);
    expect(calls).toContain('abort');
    expect(images.get(body.imageId)?.status).toBe('FAILED');
  });

  it('lists images', async () => {
    setup();
    await start('a.jpg', 1000);
    const response = await send({ method: 'GET', url: '/images' });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toHaveLength(1);
    expect(response.json().items[0]).toMatchObject({ originalFilename: 'a.jpg', kind: 'JPEG' });
  });

  it('does not queue a photo that was cancelled', async () => {
    const { queued } = setup();
    const { body } = await start();
    await send({ method: 'DELETE', url: `/uploads/${body.imageId}` });
    expect(queued).toEqual([]);
  });
});

describe('GET /images: preview state and addresses', () => {
  async function listed(worker: Partial<ImageRow>, status: 'UPLOADED' | 'FAILED' = 'UPLOADED') {
    const { images } = setup();
    const { body } = await start('a.jpg', 1000);
    Object.assign(images.get(body.imageId)!, { status, worker });
    const response = await send({ method: 'GET', url: '/images' });
    return response.json().items[0];
  }

  it('says PENDING, with no addresses, while the worker has not finished', async () => {
    const item = await listed({});
    expect(item).toMatchObject({
      previewState: 'PENDING',
      thumbnailUrl: null,
      previewUrl: null,
      sha256: null,
      problem: null,
    });
  });

  it('says READY, and signs both copies, once the worker has made them', async () => {
    const item = await listed({
      processedAt: new Date(),
      thumbnailKey: 'c/studio-alice/i/1/thumbnail.jpg',
      previewKey: 'c/studio-alice/i/1/preview.jpg',
      sha256: 'abc',
      width: 6000,
      height: 4000,
      takenAt: new Date('2024-03-09T14:05:06Z'),
    });
    expect(item).toMatchObject({
      previewState: 'READY',
      thumbnailUrl: 'http://storage.test/c/studio-alice/i/1/thumbnail.jpg?download=1',
      previewUrl: 'http://storage.test/c/studio-alice/i/1/preview.jpg?download=1',
      sha256: 'abc',
      width: 6000,
      height: 4000,
      takenAt: '2024-03-09T14:05:06',
    });
  });

  it('says UNAVAILABLE, with the reason, when the worker finished without copies', async () => {
    const item = await listed({
      processedAt: new Date(),
      sha256: 'abc',
      processingError: 'This RAW file has no preview inside it.',
    });
    expect(item).toMatchObject({
      previewState: 'UNAVAILABLE',
      thumbnailUrl: null,
      sha256: 'abc',
      problem: 'This RAW file has no preview inside it.',
    });
  });

  it('says UNAVAILABLE for an upload that failed, since no copies will ever come', async () => {
    expect((await listed({}, 'FAILED')).previewState).toBe('UNAVAILABLE');
  });

  it('never signs an address when only one of the two copies exists', async () => {
    const item = await listed({ thumbnailKey: 'c/x/i/1/thumbnail.jpg' });
    expect(item).toMatchObject({ thumbnailUrl: null, previewUrl: null });
  });
});

describe('POST /images/delete', () => {
  async function uploaded(name = 'a.jpg') {
    const { body } = await start(name, 1000);
    await send({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: [{ partNumber: 1, etag: '"a"' }] },
    });
    return body.imageId;
  }
  const remove = (imageIds: unknown, user: string | null = 'alice') =>
    send({ method: 'POST', url: '/images/delete', payload: { imageIds } }, user);

  it('removes finished photos from the list and says how many', async () => {
    setup();
    const first = await uploaded('a.jpg');
    await uploaded('b.jpg');
    const response = await remove([first]);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ deleted: 1 });
    const list = await send({ method: 'GET', url: '/images' });
    expect(
      list.json().items.map((item: { originalFilename: string }) => item.originalFilename),
    ).toEqual(['b.jpg']);
  });

  it('counts a photo once, even when it is named twice or deleted again', async () => {
    setup();
    const id = await uploaded();
    expect((await remove([id, id])).json()).toEqual({ deleted: 1 });
    expect((await remove([id])).json()).toEqual({ deleted: 0 });
  });

  it('leaves photos that are still uploading alone', async () => {
    setup();
    const { body } = await start();
    expect((await remove([body.imageId])).json()).toEqual({ deleted: 0 });
    expect((await send({ method: 'GET', url: '/images' })).json().items).toHaveLength(1);
  });

  it('deletes a cancelled upload', async () => {
    setup();
    const { body } = await start();
    await send({ method: 'DELETE', url: `/uploads/${body.imageId}` });
    expect((await remove([body.imageId])).json()).toEqual({ deleted: 1 });
  });

  it("never deletes another studio's photo, and does not say it exists", async () => {
    setup();
    const id = await uploaded();
    expect((await remove([id], 'bob')).json()).toEqual({ deleted: 0 });
    expect((await send({ method: 'GET', url: '/images' })).json().items).toHaveLength(1);
  });

  it('refuses an empty list, an id that is not a uuid, and too many ids', async () => {
    setup();
    expect((await remove([])).statusCode).toBe(400);
    expect((await remove(['not-an-id'])).statusCode).toBe(400);
    const many = Array.from({ length: 501 }, () => randomUUID());
    expect((await remove(many)).statusCode).toBe(400);
  });

  it('needs a login', async () => {
    setup();
    expect((await remove([randomUUID()], null)).statusCode).toBe(401);
  });
});

describe('studios cannot see each other', () => {
  it("answers 404 for another studio's upload on every route", async () => {
    setup();
    const { body } = await start('a.jpg', 1000);
    const id = body.imageId;
    const attempts = [
      send({ method: 'GET', url: `/uploads/${id}/parts` }, 'bob'),
      send({ method: 'GET', url: `/uploads/${id}/parts/1/url` }, 'bob'),
      send(
        {
          method: 'POST',
          url: `/uploads/${id}/complete`,
          payload: { parts: [{ partNumber: 1, etag: '"a"' }] },
        },
        'bob',
      ),
      send({ method: 'DELETE', url: `/uploads/${id}` }, 'bob'),
    ];
    for (const response of await Promise.all(attempts)) expect(response.statusCode).toBe(404);
  });

  it("lists only the signed-in studio's images", async () => {
    setup();
    await start('alice.jpg', 1000);
    const bobs = await send({ method: 'GET', url: '/images' }, 'bob');
    expect(bobs.json().items).toHaveLength(0);
  });

  it('refuses every upload route without a login', async () => {
    setup();
    const { body } = await start('a.jpg', 1000);
    const id = body.imageId;
    const routes = [
      { method: 'GET', url: '/images' },
      { method: 'POST', url: '/uploads', payload: { filename: 'a.jpg', bytes: 10 } },
      { method: 'GET', url: `/uploads/${id}/parts` },
      { method: 'GET', url: `/uploads/${id}/parts/1/url` },
      { method: 'POST', url: `/uploads/${id}/complete`, payload: { parts: [] } },
      { method: 'DELETE', url: `/uploads/${id}` },
    ] as const;
    for (const route of routes) {
      expect((await send(route, null)).statusCode, `${route.method} ${route.url}`).toBe(401);
    }
  });
});
