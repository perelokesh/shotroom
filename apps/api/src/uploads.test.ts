import { randomUUID } from 'node:crypto';
import { UPLOAD_PART_SIZE, type ImageSummary } from '@shotroom/shared';
import type { PartInfo, UploadStorage } from '@shotroom/storage';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import type { ImageRepo, ImageStatus, UploadRecord } from './images';

const env = { NODE_ENV: 'test' as const, WEB_ORIGIN: 'http://localhost:5173' };
const ok = async () => {};

/** A database kept in memory. */
function memoryRepo(withCompany = true) {
  const images = new Map<string, UploadRecord & { filename: string; createdAt: Date }>();
  const repo: ImageRepo = {
    currentCompanyId: async () => (withCompany ? 'company-1' : null),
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
      });
      return imageId;
    },
    attachOriginal: async ({ imageId, storageKey, bytes, uploadId }) => {
      const image = images.get(imageId)!;
      Object.assign(image, { storageKey, bytes, uploadId });
    },
    findUpload: async (companyId, imageId) => {
      const image = images.get(imageId);
      return image && image.companyId === companyId ? image : null;
    },
    finishUpload: async (imageId, status) => {
      Object.assign(images.get(imageId)!, { status, uploadId: null });
    },
    list: async (): Promise<ImageSummary[]> =>
      [...images.values()].map((image) => ({
        id: image.imageId,
        originalFilename: image.filename,
        kind: image.kind,
        status: image.status as ImageStatus,
        bytes: image.bytes,
        createdAt: image.createdAt.toISOString(),
      })),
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
    ...overrides,
  };
  return { storage, calls };
}

let app: ReturnType<typeof buildApp>;
afterEach(async () => {
  await app.close();
});

function setup(options: { withCompany?: boolean; storage?: Partial<UploadStorage> } = {}) {
  const { repo, images } = memoryRepo(options.withCompany ?? true);
  const { storage, calls } = fakeStorage(options.storage);
  app = buildApp({ env, checkDatabase: ok, checkStorage: ok, uploads: { repo, storage } });
  return { images, calls };
}

async function start(filename = 'IMG_0001.JPG', bytes = 1000) {
  const response = await app.inject({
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
    expect(calls[0]).toMatch(/^create c\/company-1\/i\/.+\/original\.jpg$/);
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

  it('tells you to seed the database when there is no studio', async () => {
    setup({ withCompany: false });
    const { response } = await start();
    expect(response.statusCode).toBe(503);
    expect(response.json().error).toContain('pnpm db:seed');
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
    const response = await app.inject({
      method: 'GET',
      url: `/uploads/${body.imageId}/parts/1/url`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().url).toContain('part=1');
  });

  it('refuses a part number outside the file', async () => {
    setup();
    const { body } = await start('a.jpg', 1000);
    const response = await app.inject({
      method: 'GET',
      url: `/uploads/${body.imageId}/parts/2/url`,
    });
    expect(response.statusCode).toBe(400);
  });

  it('lists the parts storage already has, so an upload can continue', async () => {
    setup();
    const { body } = await start();
    const response = await app.inject({ method: 'GET', url: `/uploads/${body.imageId}/parts` });
    expect(response.json()).toEqual({ parts: [{ partNumber: 1, etag: '"a"', size: 10 }] });
  });

  it('answers 404 for an unknown or malformed id', async () => {
    setup();
    expect((await app.inject({ method: 'GET', url: '/uploads/nope/parts' })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: `/uploads/${randomUUID()}/parts` })).statusCode,
    ).toBe(404);
  });
});

describe('POST /uploads/:id/complete', () => {
  const parts = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ partNumber: i + 1, etag: `"e${i + 1}"` }));

  it('completes when every part is present and the size matches', async () => {
    const { images, calls } = setup();
    const { body } = await start('a.jpg', 1000);
    const response = await app.inject({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: parts(1) },
    });
    expect(response.statusCode).toBe(200);
    expect(images.get(body.imageId)?.status).toBe('UPLOADED');
    expect(calls).toContain('complete');
  });

  it('refuses when parts are missing or repeated', async () => {
    setup();
    const { body } = await start('a.arw', 100 * 1024 * 1024);
    const missing = await app.inject({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: parts(3) },
    });
    expect(missing.statusCode).toBe(400);
    const repeated = await app.inject({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: [...parts(3), { partNumber: 3, etag: '"x"' }] },
    });
    expect(repeated.statusCode).toBe(400);
  });

  it('marks the image failed when the stored size is wrong', async () => {
    const { images } = setup({ storage: { size: async () => 999 } });
    const { body } = await start('a.jpg', 1000);
    const response = await app.inject({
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
    await app.inject({ method: 'POST', url, payload: { parts: parts(1) } });
    const again = await app.inject({ method: 'POST', url, payload: { parts: parts(1) } });
    expect(again.statusCode).toBe(409);
  });
});

describe('DELETE /uploads/:id and GET /images', () => {
  it('cancels an upload in storage and marks it failed', async () => {
    const { images, calls } = setup();
    const { body } = await start();
    const response = await app.inject({ method: 'DELETE', url: `/uploads/${body.imageId}` });
    expect(response.statusCode).toBe(204);
    expect(calls).toContain('abort');
    expect(images.get(body.imageId)?.status).toBe('FAILED');
  });

  it('lists images', async () => {
    setup();
    await start('a.jpg', 1000);
    const response = await app.inject({ method: 'GET', url: '/images' });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toHaveLength(1);
    expect(response.json().items[0]).toMatchObject({ originalFilename: 'a.jpg', kind: 'JPEG' });
  });
});
