import type { CreateUploadResponse } from '@shotroom/shared';
import { describe, expect, it, vi } from 'vitest';
import { RequestError, SessionEndedError } from '../api/http';
import type { ResumeStore } from './resumeStore';
import { createUploadQueue, refusalOf, type UploadQueueDeps } from './useUploadQueue';

const project = { id: 'p1', name: 'Wedding' };

function file(name: string, bytes = 10): File {
  return new File([new Uint8Array(bytes)], name, { lastModified: 1 });
}

function plan(imageId: string): CreateUploadResponse {
  return {
    imageId,
    uploadId: `u-${imageId}`,
    partSize: 1024,
    partCount: 1,
  } as CreateUploadResponse;
}

/** A promise the test settles by hand, to hold an upload open. */
function gate() {
  let open!: () => void;
  let fail!: (error: unknown) => void;
  const promise = new Promise<void>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { promise, open, fail };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function memoryResume(saved: Map<string, CreateUploadResponse> = new Map()): ResumeStore {
  return {
    find: (f) => saved.get(f.name) ?? null,
    remember: (f, _projectId, p) => void saved.set(f.name, p),
    forget: (f) => void saved.delete(f.name),
  };
}

function setup(change: Partial<UploadQueueDeps> = {}) {
  let made = 0;
  const deps: UploadQueueDeps = {
    createUpload: vi.fn(async () => plan(`img-${++made}`)),
    sendFile: vi.fn(async () => {}),
    cancelUpload: vi.fn(async () => {}),
    deletePhotos: vi.fn(async () => 1),
    resume: memoryResume(),
    onBatchEnd: vi.fn(),
    onRemoved: vi.fn(),
    onSessionEnded: vi.fn(),
    ...change,
  };
  const queue = createUploadQueue(deps);
  const add = (...files: File[]) => {
    queue.offer(files);
    queue.start(project);
  };
  const statuses = () => queue.getState().uploads.map((upload) => upload.status);
  return { deps, queue, add, statuses };
}

describe('refusalOf', () => {
  it('turns a phone picture away with what to do instead', () => {
    expect(refusalOf(file('IMG_0001.HEIC'))).toBe(
      'Set your camera to save JPEG or RAW, then upload again.',
    );
    expect(refusalOf(file('IMG_0002.heif'))).toBe(
      'Set your camera to save JPEG or RAW, then upload again.',
    );
  });

  it('takes JPEG and RAW, and refuses empty and other files', () => {
    expect(refusalOf(file('a.jpg'))).toBeNull();
    expect(refusalOf(file('a.NEF'))).toBeNull();
    expect(refusalOf(file('a.jpg', 0))).toBe('The file is empty.');
    expect(refusalOf(file('a.png'))).toMatch(/Upload JPEG or RAW files/);
  });
});

describe('createUploadQueue', () => {
  it('keeps refused files out of the queue and says why', () => {
    const { queue } = setup();
    queue.offer([file('a.jpg'), file('b.heic')]);
    expect(queue.getState().pending?.map((f) => f.name)).toEqual(['a.jpg']);
    expect(queue.getState().skipped).toEqual([
      { name: 'b.heic', reason: 'Set your camera to save JPEG or RAW, then upload again.' },
    ]);
  });

  it('gives the files of one batch one batch id, and the next batch a new one', async () => {
    const held = gate();
    const batchOf = new Map<string, string | undefined>();
    const { add } = setup({
      sendFile: vi.fn(async (f: File, _p: CreateUploadResponse, hooks) => {
        batchOf.set(f.name, hooks.batchId);
        if (f.name === 'a.jpg') await held.promise;
      }),
    });
    add(file('a.jpg'), file('b.jpg'));
    await flush();
    // Added while a.jpg is still on its way: the same batch.
    add(file('c.jpg'));
    await flush();
    held.open();
    await flush();
    // Added once the queue is idle: a new batch.
    add(file('d.jpg'));
    await flush();
    const first = batchOf.get('a.jpg');
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect([batchOf.get('b.jpg'), batchOf.get('c.jpg')]).toEqual([first, first]);
    expect(batchOf.get('d.jpg')).toMatch(/^[0-9a-f-]{36}$/);
    expect(batchOf.get('d.jpg')).not.toBe(first);
  });

  it('sends three files at a time, and the next starts when one ends', async () => {
    const gates = new Map<string, ReturnType<typeof gate>>();
    const { add, statuses } = setup({
      sendFile: vi.fn((f: File) => {
        const g = gate();
        gates.set(f.name, g);
        return g.promise;
      }),
    });
    add(...['1', '2', '3', '4', '5'].map((n) => file(`${n}.jpg`)));
    await flush();
    expect(gates.size).toBe(3);
    expect(statuses()).toEqual(['uploading', 'uploading', 'uploading', 'waiting', 'waiting']);
    gates.get('2.jpg')!.open();
    await flush();
    expect(gates.size).toBe(4);
    expect(statuses().filter((s) => s === 'uploading')).toHaveLength(3);
  });

  it('retries with the same plan, so parts that arrived are not sent again', async () => {
    const tries: string[] = [];
    let first = true;
    const { deps, queue, add, statuses } = setup({
      sendFile: vi.fn(async (_f: File, p: CreateUploadResponse) => {
        tries.push(p.imageId);
        if (first) {
          first = false;
          throw new Error('The connection to storage was lost.');
        }
      }),
    });
    add(file('a.jpg'));
    await flush();
    expect(statuses()).toEqual(['failed']);
    expect(queue.getState().uploads[0]?.message).toBe('The connection to storage was lost.');
    queue.retry(queue.getState().uploads[0]!.id);
    await flush();
    expect(statuses()).toEqual(['done']);
    expect(tries).toEqual(['img-1', 'img-1']);
    expect(deps.createUpload).toHaveBeenCalledTimes(1);
  });

  it('files the uploads of an event page under that event, and resumes them only there', async () => {
    const resume = { ...memoryResume(), find: vi.fn(() => null), remember: vi.fn() };
    const { deps, queue } = setup({ resume });
    queue.offer([file('a.jpg')]);
    queue.start({ ...project, event: { id: 'e1', name: 'Sangeet' } });
    await flush();
    expect(deps.createUpload).toHaveBeenCalledWith(expect.anything(), 'p1', 'e1');
    expect(resume.find).toHaveBeenCalledWith(expect.anything(), 'p1/e1');
    expect(resume.remember).toHaveBeenCalledWith(expect.anything(), 'p1/e1', expect.anything());
    expect(queue.getState().uploads[0]?.event).toEqual({ id: 'e1', name: 'Sangeet' });
  });

  it('sends no event for a project upload', async () => {
    const { deps, add, queue } = setup();
    add(file('a.jpg'));
    await flush();
    expect(deps.createUpload).toHaveBeenCalledWith(expect.anything(), 'p1');
    expect(queue.getState().uploads[0]?.event).toBeUndefined();
  });

  it('continues from a plan saved before the page was closed', async () => {
    const resume = memoryResume(new Map([['a.jpg', plan('saved')]]));
    const { deps, add } = setup({ resume });
    add(file('a.jpg'));
    await flush();
    expect(deps.createUpload).not.toHaveBeenCalled();
    expect(deps.sendFile).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ imageId: 'saved' }),
      expect.anything(),
    );
    expect(resume.find(file('a.jpg'), 'p1')).toBeNull();
  });

  it('starts again when the saved plan is stale', async () => {
    const resume = memoryResume(new Map([['a.jpg', plan('gone')]]));
    const { deps, add, statuses } = setup({
      resume,
      sendFile: vi.fn(async (_f: File, p: CreateUploadResponse) => {
        if (p.imageId === 'gone') throw new RequestError('Upload not found.', 404);
      }),
    });
    add(file('a.jpg'));
    await flush();
    expect(deps.createUpload).toHaveBeenCalledTimes(1);
    expect(statuses()).toEqual(['done']);
  });

  it('says when the login ended', async () => {
    const { deps, add, statuses } = setup({
      createUpload: vi.fn(async () => {
        throw new SessionEndedError();
      }),
    });
    add(file('a.jpg'));
    await flush();
    expect(deps.onSessionEnded).toHaveBeenCalled();
    expect(statuses()).toEqual(['failed']);
  });

  it('frees the space of a removed upload and deletes its photo', async () => {
    const g = gate();
    const { deps, queue, add } = setup({ sendFile: vi.fn(() => g.promise) });
    add(file('a.jpg'));
    await flush();
    queue.remove(queue.getState().uploads[0]!.id);
    await flush();
    expect(deps.cancelUpload).toHaveBeenCalledWith('img-1');
    expect(deps.deletePhotos).toHaveBeenCalledWith(['img-1']);
    expect(deps.onRemoved).toHaveBeenCalled();
    expect(queue.getState().uploads).toEqual([]);
  });

  it('tells the library once per batch, not once per file', async () => {
    const { deps, add, statuses } = setup();
    add(...Array.from({ length: 50 }, (_, n) => file(`IMG_${n}.jpg`)));
    for (let n = 0; n < 30; n++) await flush();
    expect(statuses().every((s) => s === 'done')).toBe(true);
    expect(deps.onBatchEnd).toHaveBeenCalledTimes(1);
  });

  it('does not tell the library when nothing arrived', async () => {
    const { deps, add } = setup({
      sendFile: vi.fn(async () => {
        throw new Error('no');
      }),
    });
    add(file('a.jpg'), file('b.jpg'));
    await flush();
    await flush();
    expect(deps.onBatchEnd).not.toHaveBeenCalled();
  });
});
