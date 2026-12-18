import { randomUUID } from 'node:crypto';
import { IMAGE_PAGE_SIZE, UPLOAD_PART_SIZE, type LibraryView } from '@shotroom/shared';
import type { PartInfo, UploadStorage } from '@shotroom/storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app';
import type { ImageRepo, ImageRow, UploadActivity, UploadRecord } from './images';
import type { JobQueue } from './jobs';
import { fakeAccounts } from './test-doubles';

const env = { NODE_ENV: 'test' as const, WEB_ORIGIN: ['http://localhost:5173'] as [string] };
/** The MD5 of "hello", as Content-MD5 carries it. */
const MD5 = 'XUFAKrxLKna5cZ2REBfFkg==';
const ok = async () => {};

/** Each test studio's one project, and one of another studio that alice must not reach. */
const PROJECTS = {
  alice: {
    id: '0198f0e0-1234-7abc-8def-0000000000a1',
    name: 'Priya & Arjun',
    company: 'studio-alice',
  },
  aliceOther: {
    id: '0198f0e0-1234-7abc-8def-0000000000a2',
    name: 'Newborn',
    company: 'studio-alice',
  },
  bob: { id: '0198f0e0-1234-7abc-8def-0000000000b1', name: 'Bob wedding', company: 'studio-bob' },
};

/** Events, by the project they belong to. */
const EVENTS = {
  haldi: {
    id: '0198f0e0-1234-7abc-8def-0000000000e1',
    name: 'Haldi',
    projectId: PROJECTS.alice.id,
  },
  newborn: {
    id: '0198f0e0-1234-7abc-8def-0000000000e2',
    name: 'Shoot',
    projectId: PROJECTS.aliceOther.id,
  },
  bob: {
    id: '0198f0e0-1234-7abc-8def-0000000000e3',
    name: 'Bob haldi',
    projectId: PROJECTS.bob.id,
  },
};

/** A database kept in memory. */
function memoryRepo() {
  const finished: { imageId: string; status: string; activity: UploadActivity | undefined }[] = [];
  const images = new Map<
    string,
    UploadRecord & {
      projectId: string;
      eventId: string | null;
      filename: string;
      createdAt: Date;
      deletedAt: Date | null;
      tags: Set<string>;
      worker: Partial<ImageRow>;
    }
  >();
  let clock = Date.UTC(2026, 11, 6);
  const toRow = (image: typeof images extends Map<string, infer V> ? V : never): ImageRow => ({
    id: image.imageId,
    originalFilename: image.filename,
    kind: image.kind,
    status: image.status,
    bytes: image.bytes,
    createdAt: image.createdAt,
    deletedAt: image.deletedAt,
    width: null,
    height: null,
    takenAt: null,
    sha256: null,
    processedAt: null,
    processingError: null,
    duplicateOf: null,
    tags: [...image.tags].sort(),
    project: (({ id, name }) => ({ id, name }))(
      Object.values(PROJECTS).find((project) => project.id === image.projectId)!,
    ),
    eventId: image.eventId,
    thumbnailKey: null,
    previewKey: null,
    ...image.worker,
  });
  const inView = (row: ImageRow, view: LibraryView) => {
    if (view === 'deleted') return row.deletedAt !== null && row.status === 'UPLOADED';
    if (row.deletedAt) return false;
    if (view === 'processing') {
      return row.status === 'UPLOADING' || (row.status === 'UPLOADED' && !row.processedAt);
    }
    if (view === 'attention') {
      return row.status === 'FAILED' || (!!row.processedAt && row.thumbnailKey === null);
    }
    return true;
  };
  const studioRows = (companyId: string) =>
    [...images.values()]
      .filter((image) => image.companyId === companyId)
      .map(toRow)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1));
  const repo: ImageRepo = {
    findProject: async (companyId, projectId) => {
      const project = Object.values(PROJECTS).find(
        (candidate) => candidate.id === projectId && candidate.company === companyId,
      );
      return project ? { id: project.id, name: project.name } : null;
    },
    findEvent: async (companyId, projectId, eventId) => {
      const event = Object.values(EVENTS).find(
        (candidate) => candidate.id === eventId && candidate.projectId === projectId,
      );
      const project = Object.values(PROJECTS).find((candidate) => candidate.id === projectId);
      return event && project?.company === companyId ? { id: event.id, name: event.name } : null;
    },
    createImage: async ({ companyId, projectId, eventId = null, originalFilename, kind }) => {
      const imageId = randomUUID();
      images.set(imageId, {
        imageId,
        companyId,
        projectId,
        eventId,
        kind,
        status: 'UPLOADING',
        storageKey: '',
        uploadId: null,
        bytes: 0,
        filename: originalFilename,
        createdAt: new Date((clock += 1000)),
        deletedAt: null,
        tags: new Set(),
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
      return image && image.companyId === companyId && !image.deletedAt ? image : null;
    },
    finishUpload: async (_companyId, imageId, status, activity) => {
      Object.assign(images.get(imageId)!, { status, uploadId: null });
      finished.push({ imageId, status, activity });
    },
    list: async ({ companyId, view, tag, projectId, eventId, after, limit }) => {
      const rows = studioRows(companyId)
        .filter((row) => inView(row, view))
        .filter((row) => !projectId || row.project.id === projectId)
        .filter((row) => !eventId || row.eventId === eventId)
        .filter((row) => !tag || row.tags.some((name) => name.toLowerCase() === tag.toLowerCase()))
        .filter(
          (row) =>
            !after ||
            row.createdAt < after.createdAt ||
            (row.createdAt.getTime() === after.createdAt.getTime() && row.id < after.id),
        );
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      return {
        rows: page,
        next: rows.length > limit && last ? { createdAt: last.createdAt, id: last.id } : null,
      };
    },
    findByIds: async (companyId, imageIds) =>
      studioRows(companyId).filter((row) => imageIds.includes(row.id) && !row.deletedAt),
    counts: async (companyId, projectId, eventId) => {
      const rows = studioRows(companyId).filter(
        (row) =>
          (!projectId || row.project.id === projectId) && (!eventId || row.eventId === eventId),
      );
      const count = (view: LibraryView) => rows.filter((row) => inView(row, view)).length;
      return {
        all: count('all'),
        processing: count('processing'),
        attention: count('attention'),
        deleted: count('deleted'),
      };
    },
    storageUsed: async (companyId) =>
      [...images.values()]
        .filter((image) => image.companyId === companyId && image.status !== 'FAILED')
        .reduce((sum, image) => sum + image.bytes, 0),
    restoreImages: async (companyId, imageIds) => {
      let restored = 0;
      for (const id of imageIds) {
        const image = images.get(id);
        if (!image || image.companyId !== companyId || !image.deletedAt) continue;
        if (image.status !== 'UPLOADED') continue;
        image.deletedAt = null;
        restored++;
      }
      return restored;
    },
    deleteImages: async (companyId, imageIds) => {
      let deleted = 0;
      const unfinished: { storageKey: string; uploadId: string }[] = [];
      for (const id of imageIds) {
        const image = images.get(id);
        if (!image || image.companyId !== companyId || image.deletedAt) continue;
        if (image.status === 'UPLOADING' && image.uploadId) {
          unfinished.push({ storageKey: image.storageKey, uploadId: image.uploadId });
          Object.assign(image, { status: 'FAILED', uploadId: null });
        }
        image.deletedAt = new Date();
        deleted++;
      }
      return { deleted, unfinished };
    },
    listTags: async (companyId) => {
      const counts = new Map<string, number>();
      for (const row of studioRows(companyId).filter((row) => !row.deletedAt)) {
        for (const name of row.tags) counts.set(name, (counts.get(name) ?? 0) + 1);
      }
      return [...counts]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => (a.name < b.name ? -1 : 1));
    },
    tagImages: async (companyId, imageIds, name) => {
      let changed = 0;
      for (const id of imageIds) {
        const image = images.get(id);
        if (!image || image.companyId !== companyId || image.deletedAt || image.tags.has(name))
          continue;
        image.tags.add(name);
        changed++;
      }
      return changed;
    },
    untagImages: async (companyId, imageIds, name) => {
      let changed = 0;
      for (const id of imageIds) {
        const image = images.get(id);
        if (image?.companyId === companyId && image.tags.delete(name)) changed++;
      }
      return changed;
    },
  };
  return { repo, images, finished };
}

/** Storage that remembers calls instead of talking to S3. */
function fakeStorage(overrides: Partial<UploadStorage> = {}) {
  const calls: string[] = [];
  const storage: UploadStorage = {
    signPut: async (key) => `http://storage.test/put/${key}`,
    create: async (key) => {
      calls.push(`create ${key}`);
      return 'upload-1';
    },
    signPart: async (key, uploadId, partNumber, md5) =>
      `http://storage.test/${key}?part=${partNumber}&u=${uploadId}&md5=${md5}`,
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
    processImage: async (_companyId, imageId) => {
      queued.push(imageId);
    },
    makeCopy: async () => {},
    processLogo: async () => {},
    ...overrides,
  };
  return { jobs, queued };
}

let app: ReturnType<typeof buildApp>;
afterEach(async () => {
  await app.close();
});

function setup(
  options: {
    storage?: Partial<UploadStorage>;
    jobs?: Partial<JobQueue>;
    storageLimitBytes?: number;
  } = {},
) {
  const { repo, images, finished } = memoryRepo();
  const { storage, calls } = fakeStorage(options.storage);
  const { jobs, queued } = fakeJobs(options.jobs);
  const { accounts } = fakeAccounts();
  app = buildApp({
    env,
    checkDatabase: ok,
    checkStorage: ok,
    accounts,
    uploads: { repo, storage, jobs, storageLimitBytes: options.storageLimitBytes },
  });
  return { images, calls, queued, repo, finished };
}

/** Sends a request as a signed-in user (alice by default), or with no login when `user` is null. */
function send(
  options: { method: 'GET' | 'POST' | 'DELETE'; url: string; payload?: object },
  user: string | null = 'alice',
) {
  return app.inject({ ...options, headers: user ? { 'x-test-user': user } : {} });
}

async function start(filename = 'IMG_0001.JPG', bytes = 1000, extra: object = {}) {
  const response = await send({
    method: 'POST',
    url: '/uploads',
    payload: { projectId: PROJECTS.alice.id, filename, bytes, ...extra },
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

  it('refuses a phone picture, and says how to get a file that works', async () => {
    const { images } = setup();
    for (const name of ['IMG_0001.HEIC', 'IMG_0002.heif']) {
      const { response } = await start(name);
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toBe('Set your camera to save JPEG or RAW, then upload again.');
    }
    expect(images.size).toBe(0);
  });

  it('rejects other files with a clear message', async () => {
    const { images } = setup();
    const { response } = await start('notes.png');
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toContain('Upload JPEG or RAW files');
    expect(images.size).toBe(0);
  });

  it('stores the project on the photo, and the library names it', async () => {
    const { images } = setup();
    const { body } = await start('IMG_0002.JPG');
    expect(images.get(body.imageId)?.projectId).toBe(PROJECTS.alice.id);
    const list = await send({ method: 'GET', url: '/images' });
    expect(list.json().items[0].project).toEqual({ id: PROJECTS.alice.id, name: 'Priya & Arjun' });
  });

  it('refuses an upload without a project (400)', async () => {
    const { images } = setup();
    const response = await send({
      method: 'POST',
      url: '/uploads',
      payload: { filename: 'a.jpg', bytes: 10 },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toContain('project');
    expect(images.size).toBe(0);
  });

  it("refuses another studio's project as not found (404)", async () => {
    const { images, calls } = setup();
    const { response } = await start('a.jpg', 10, { projectId: PROJECTS.bob.id });
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toContain('Project not found');
    expect(images.size).toBe(0);
    expect(calls).toEqual([]);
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

describe('storage limit', () => {
  it('refuses an upload that would take the studio past its storage limit', async () => {
    setup({ storageLimitBytes: 1500 });
    expect((await start('a.jpg', 1000)).response.statusCode).toBe(200);
    const { response } = await start('b.jpg', 1000);
    expect(response.statusCode).toBe(413);
    expect(response.json().error).toMatch(/^Your studio has used/);
  });
});

describe('signing and listing parts', () => {
  it('signs a part that belongs to the file', async () => {
    setup();
    const { body } = await start();
    const response = await send({
      method: 'GET',
      url: `/uploads/${body.imageId}/parts/1/url?md5=${MD5}`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().url).toContain('part=1');
  });

  it('signs the part checksum into the address, and refuses a part without one', async () => {
    setup();
    const { body } = await start();
    const signed = await send({
      method: 'GET',
      url: `/uploads/${body.imageId}/parts/1/url?md5=${MD5}`,
    });
    expect(signed.json().url).toContain(`md5=${MD5}`);
    for (const query of ['', '?md5=nope']) {
      const response = await send({
        method: 'GET',
        url: `/uploads/${body.imageId}/parts/1/url${query}`,
      });
      expect(response.statusCode).toBe(400);
    }
  });

  it('hands out the address of a one-part file with the plan, when its checksum is given', async () => {
    setup();
    const { body } = await start('a.jpg', 1000, { firstPartMd5: MD5 });
    expect((body as { firstPartUrl?: string }).firstPartUrl).toContain('part=1');
    const big = await start('b.arw', UPLOAD_PART_SIZE + 1, { firstPartMd5: MD5 });
    expect((big.body as { firstPartUrl?: string }).firstPartUrl).toBeUndefined();
  });

  it('refuses a part number outside the file', async () => {
    setup();
    const { body } = await start('a.jpg', 1000);
    const response = await send({
      method: 'GET',
      url: `/uploads/${body.imageId}/parts/2/url?md5=${MD5}`,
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

  it('names who sent the file and its batch, for the activity log', async () => {
    const { finished } = setup();
    const batchId = '0198f0e0-1234-7abc-8def-0000000000b1';
    const { body } = await start('a.jpg', 1000);
    await send({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: parts(1), batchId },
    });
    expect(finished).toEqual([
      { imageId: body.imageId, status: 'UPLOADED', activity: { actorUserId: 'alice', batchId } },
    ]);
  });

  it('makes a file without a batch id a line of its own, and refuses a batch id that is not a uuid', async () => {
    const { finished } = setup();
    const { body } = await start('a.jpg', 1000);
    const bad = await send({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: parts(1), batchId: 'batch-1' },
    });
    expect(bad.statusCode).toBe(400);
    await send({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: parts(1) },
    });
    expect(finished.at(-1)?.activity).toEqual({ actorUserId: 'alice', batchId: null });
  });

  it('writes no activity for a file whose stored size is wrong', async () => {
    const { finished } = setup({ storage: { size: async () => 999 } });
    const { body } = await start('a.jpg', 1000);
    await send({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: parts(1), batchId: '0198f0e0-1234-7abc-8def-0000000000b1' },
    });
    expect(finished).toEqual([{ imageId: body.imageId, status: 'FAILED', activity: undefined }]);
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

describe('GET /images', () => {
  async function uploaded(name: string) {
    const { body } = await start(name, 1000);
    await send({
      method: 'POST',
      url: `/uploads/${body.imageId}/complete`,
      payload: { parts: [{ partNumber: 1, etag: '"a"' }] },
    });
    return body.imageId;
  }
  const names = (response: { json(): { items: { originalFilename: string }[] } }) =>
    response.json().items.map((item) => item.originalFilename);

  it('hands the library out a page at a time, newest first, with counts over all of it', async () => {
    setup();
    for (let index = 0; index < IMAGE_PAGE_SIZE + 2; index++) await uploaded(`p${index}.jpg`);
    const first = await send({ method: 'GET', url: '/images' });
    expect(first.json().items).toHaveLength(IMAGE_PAGE_SIZE);
    expect(names(first)[0]).toBe(`p${IMAGE_PAGE_SIZE + 1}.jpg`);
    expect(first.json().counts).toMatchObject({
      all: IMAGE_PAGE_SIZE + 2,
      processing: IMAGE_PAGE_SIZE + 2,
    });
    const cursor = first.json().nextCursor as string;
    const second = await send({ method: 'GET', url: `/images?cursor=${cursor}` });
    expect(names(second)).toEqual(['p1.jpg', 'p0.jpg']);
    expect(second.json().nextCursor).toBeNull();
  });

  it('filters by what needs attention, and refuses an unknown filter or page', async () => {
    const { images } = setup();
    await uploaded('fine.jpg');
    const broken = await uploaded('broken.jpg');
    images.get(broken)!.worker = { processedAt: new Date(), processingError: 'No preview' };
    expect(names(await send({ method: 'GET', url: '/images?view=attention' }))).toEqual([
      'broken.jpg',
    ]);
    expect((await send({ method: 'GET', url: '/images?view=nope' })).statusCode).toBe(400);
    expect((await send({ method: 'GET', url: '/images?cursor=bad' })).statusCode).toBe(400);
  });

  it('looks up chosen photos by id, only from this studio', async () => {
    setup();
    const mine = await uploaded('mine.jpg');
    await uploaded('other.jpg');
    const response = await send({ method: 'GET', url: `/images?ids=${mine},not-an-id` });
    expect(names(response)).toEqual(['mine.jpg']);
    expect((await send({ method: 'GET', url: `/images?ids=${mine}` }, 'bob')).json().items).toEqual(
      [],
    );
  });

  it('keeps deleted photos in Recently deleted, where they can be restored', async () => {
    setup();
    const id = await uploaded('oops.jpg');
    await send({ method: 'POST', url: '/images/delete', payload: { imageIds: [id] } });
    const deleted = await send({ method: 'GET', url: '/images?view=deleted' });
    expect(names(deleted)).toEqual(['oops.jpg']);
    expect(deleted.json().items[0].deletedAt).not.toBeNull();
    expect(deleted.json().counts).toMatchObject({ all: 0, deleted: 1 });

    expect(
      (
        await send({ method: 'POST', url: '/images/restore', payload: { imageIds: [id] } }, 'bob')
      ).json(),
    ).toEqual({ restored: 0 });
    const restored = await send({
      method: 'POST',
      url: '/images/restore',
      payload: { imageIds: [id] },
    });
    expect(restored.json()).toEqual({ restored: 1 });
    expect(names(await send({ method: 'GET', url: '/images' }))).toEqual(['oops.jpg']);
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

  it('lets only the studio owner delete; a member gets 403 and the photo stays', async () => {
    setup();
    const id = await uploaded();
    const response = await remove([id], 'dave');
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'Only the studio owner can do this.' });
    expect((await send({ method: 'GET', url: '/images' })).json().items).toHaveLength(1);
  });

  it('counts a photo once, even when it is named twice or deleted again', async () => {
    setup();
    const id = await uploaded();
    expect((await remove([id, id])).json()).toEqual({ deleted: 1 });
    expect((await remove([id])).json()).toEqual({ deleted: 0 });
  });

  it('deletes an unfinished upload and frees its parts in storage', async () => {
    const { calls, images } = setup();
    const { body } = await start();
    expect((await remove([body.imageId])).json()).toEqual({ deleted: 1 });
    expect(calls).toContain('abort');
    expect(images.get(body.imageId)).toMatchObject({ status: 'FAILED', uploadId: null });
    expect((await send({ method: 'GET', url: '/images' })).json().items).toHaveLength(0);
    const parts = await send({ method: 'GET', url: `/uploads/${body.imageId}/parts` });
    expect(parts.statusCode).toBe(404);
  });

  it('still deletes an unfinished upload when storage cannot abort it', async () => {
    setup({
      storage: {
        abort: async () => {
          throw new Error('storage is down');
        },
      },
    });
    const { body } = await start();
    const response = await remove([body.imageId]);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ deleted: 1 });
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
      send({ method: 'GET', url: `/uploads/${id}/parts/1/url?md5=${MD5}` }, 'bob'),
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
      { method: 'GET', url: `/uploads/${id}/parts/1/url?md5=${MD5}` },
      { method: 'POST', url: `/uploads/${id}/complete`, payload: { parts: [] } },
      { method: 'DELETE', url: `/uploads/${id}` },
    ] as const;
    for (const route of routes) {
      expect((await send(route, null)).statusCode, `${route.method} ${route.url}`).toBe(401);
    }
  });
});

describe('tags', () => {
  it('puts a tag on photos, lists it with its count, filters by it and takes it off', async () => {
    const { repo } = setup();
    const photo = (companyId: string, originalFilename: string) =>
      repo.createImage({
        companyId,
        projectId: companyId === 'studio-bob' ? PROJECTS.bob.id : PROJECTS.alice.id,
        originalFilename,
        kind: 'JPEG',
      });
    const a = await photo('studio-alice', 'a.jpg');
    await photo('studio-alice', 'b.jpg');
    const other = await photo('studio-bob', 'c.jpg');

    const tagged = await send({
      method: 'POST',
      url: '/images/tag',
      payload: { imageIds: [a, other], name: '  first   look ' },
    });
    expect(tagged.json()).toEqual({ changed: 1 });

    const tags = await send({ method: 'GET', url: '/tags' });
    expect(tags.json()).toEqual({ tags: [{ name: 'first look', count: 1 }] });

    const list = await send({ method: 'GET', url: '/images?tag=First%20look' });
    expect(list.json().items.map((item: { id: string }) => item.id)).toEqual([a]);
    expect(list.json().items[0].tags).toEqual(['first look']);

    const untagged = await send({
      method: 'POST',
      url: '/images/untag',
      payload: { imageIds: [a], name: 'first look' },
    });
    expect(untagged.json()).toEqual({ changed: 1 });

    const blank = await send({
      method: 'POST',
      url: '/images/tag',
      payload: { imageIds: [a], name: '  ' },
    });
    expect(blank.statusCode).toBe(400);
  });
});

describe('project filter', () => {
  it("lists only one project's photos, and refuses a project id that is not an id", async () => {
    const { repo } = setup();
    const list = vi.spyOn(repo, 'list');
    const a = (await start('a.jpg')).body.imageId;
    await start('b.jpg', 1000, { projectId: PROJECTS.aliceOther.id });

    const ok = await send({ method: 'GET', url: `/images?projectId=${PROJECTS.alice.id}` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().items.map((item: { id: string }) => item.id)).toEqual([a]);
    expect(ok.json().counts.all).toBe(1);
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ companyId: 'studio-alice', projectId: PROJECTS.alice.id }),
    );

    const bad = await send({ method: 'GET', url: '/images?projectId=nope' });
    expect(bad.statusCode).toBe(400);
    expect(list).toHaveBeenCalledTimes(1);
  });
});

describe('uploading into an event', () => {
  it('files the photo under an event of its project', async () => {
    const { images } = setup();
    const { response, body } = await start('haldi.jpg', 1000, { eventId: EVENTS.haldi.id });
    expect(response.statusCode).toBe(200);
    expect(images.get(body.imageId)?.eventId).toBe(EVENTS.haldi.id);
    // Without one, the photo is in the project and under no event, as before.
    const loose = await start('loose.jpg');
    expect(images.get(loose.body.imageId)?.eventId).toBeNull();
  });

  it("refuses another project's event, another studio's, and one that is not an id", async () => {
    const { images } = setup();
    const otherProject = await start('a.jpg', 1000, { eventId: EVENTS.newborn.id });
    expect(otherProject.response.statusCode).toBe(404);
    expect(otherProject.response.json().error).toBe(
      'Event not found in this project. Reload the page.',
    );
    expect((await start('b.jpg', 1000, { eventId: EVENTS.bob.id })).response.statusCode).toBe(404);
    expect((await start('c.jpg', 1000, { eventId: 'haldi' })).response.statusCode).toBe(400);
    // Nothing was made for any of them.
    expect(images.size).toBe(0);
  });

  it("lists one event's photos with that event's counts, and refuses an event id that is not an id", async () => {
    const { repo } = setup();
    const list = vi.spyOn(repo, 'list');
    const haldi = (await start('haldi.jpg', 1000, { eventId: EVENTS.haldi.id })).body.imageId;
    await start('loose.jpg');

    const ok = await send({ method: 'GET', url: `/images?eventId=${EVENTS.haldi.id}` });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().items.map((item: { id: string }) => item.id)).toEqual([haldi]);
    expect(ok.json().items[0].eventId).toBe(EVENTS.haldi.id);
    expect(ok.json().counts.all).toBe(1);
    expect(list).toHaveBeenLastCalledWith(
      expect.objectContaining({ companyId: 'studio-alice', eventId: EVENTS.haldi.id }),
    );
    // Bob asking for Alice's event gets an empty list: the studio comes from the login.
    const bob = await send({ method: 'GET', url: `/images?eventId=${EVENTS.haldi.id}` }, 'bob');
    expect(bob.json().items).toEqual([]);

    expect((await send({ method: 'GET', url: '/images?eventId=nope' })).statusCode).toBe(400);
  });
});
