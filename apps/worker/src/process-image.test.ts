import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Analysis, ImageReader } from './imaging/reader';
import {
  processImage,
  type Files,
  type ImageToProcess,
  type ProcessedImage,
  type ProcessingRepo,
} from './process-image';

const IMAGE: ImageToProcess = {
  imageId: 'img-1',
  companyId: 'co-1',
  kind: 'JPEG',
  status: 'UPLOADED',
  processedAt: null,
  original: { storageKey: 'c/co-1/i/img-1/original.jpg', bytes: 1000 },
};

const GOOD: Analysis = {
  width: 6000,
  height: 4000,
  takenAt: new Date('2024-03-09T14:05:06Z'),
  problem: null,
  copies: {
    preview: {
      buffer: Buffer.from('preview-bytes'),
      contentType: 'image/jpeg',
      width: 2048,
      height: 1365,
    },
    grid: { buffer: Buffer.from('grid-b'), contentType: 'image/webp', width: 1080, height: 720 },
    thumbnail: { buffer: Buffer.from('thumb'), contentType: 'image/webp', width: 480, height: 320 },
  },
};

let tempRoot: string;
beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'shotroom-process-test-'));
});
afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

function setup(
  options: {
    image?: Partial<ImageToProcess> | null;
    stored?: number;
    analysis?: Analysis;
    readerError?: Error;
    /** The earlier photo with the same file, if any. */
    duplicate?: string;
  } = {},
) {
  const saved: ProcessedImage[] = [];
  const puts: { key: string; contentType: string }[] = [];
  const found = options.image === null ? null : { ...IMAGE, ...options.image };
  const repo: ProcessingRepo = {
    find: async () => found,
    save: async (result) => {
      saved.push(result);
    },
    giveUp: async () => {},
    findDuplicate: async (_companyId, _imageId, sha256) =>
      sha256 === 'abc123' ? (options.duplicate ?? null) : null,
    listWaiting: async () => [],
  };
  const files: Files = {
    download: async () => ({ bytes: options.stored ?? 1000, sha256: 'abc123' }),
    put: async (key, _body, contentType) => {
      puts.push({ key, contentType });
    },
  };
  const reader: ImageReader = {
    read: async () => {
      if (options.readerError) throw options.readerError;
      return options.analysis ?? GOOD;
    },
    source: async () => null,
    close: async () => {},
  };
  return { deps: { repo, files, reader, tempRoot }, saved, puts };
}

const REF = { companyId: 'co-1', imageId: 'img-1' };

describe('processImage', () => {
  it('stores both copies, then saves the hash, the size and the copies in one step', async () => {
    const { deps, saved, puts } = setup();
    expect(await processImage(deps, REF)).toBe('processed');

    expect(puts).toEqual([
      { key: 'c/co-1/i/img-1/preview.jpg', contentType: 'image/jpeg' },
      { key: 'c/co-1/i/img-1/grid.webp', contentType: 'image/webp' },
      { key: 'c/co-1/i/img-1/thumbnail.webp', contentType: 'image/webp' },
    ]);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      imageId: 'img-1',
      companyId: 'co-1',
      sha256: 'abc123',
      width: 6000,
      height: 4000,
      problem: null,
      preview: {
        storageKey: 'c/co-1/i/img-1/preview.jpg',
        contentType: 'image/jpeg',
        bytes: 13,
        width: 2048,
        height: 1365,
      },
      grid: {
        storageKey: 'c/co-1/i/img-1/grid.webp',
        contentType: 'image/webp',
        bytes: 6,
        width: 1080,
        height: 720,
      },
      thumbnail: {
        storageKey: 'c/co-1/i/img-1/thumbnail.webp',
        contentType: 'image/webp',
        bytes: 5,
        width: 480,
        height: 320,
      },
    });
  });

  it('notes an earlier photo of the studio with the very same file', async () => {
    const { deps, saved } = setup({ duplicate: 'img-0' });
    await processImage(deps, REF);
    expect(saved[0]?.duplicateOfId).toBe('img-0');
    const fresh = setup();
    await processImage(fresh.deps, REF);
    expect(fresh.saved[0]?.duplicateOfId).toBeNull();
  });

  it('still saves the hash when no copies could be made, and says why', async () => {
    const analysis: Analysis = { ...GOOD, copies: null, problem: 'No preview inside.' };
    const { deps, saved, puts } = setup({ analysis });
    expect(await processImage(deps, REF)).toBe('processed');
    expect(puts).toEqual([]);
    expect(saved[0]).toMatchObject({
      sha256: 'abc123',
      problem: 'No preview inside.',
      preview: null,
      grid: null,
      thumbnail: null,
    });
  });

  it.each([
    ['is not in the database', null],
    ['is still uploading', { status: 'UPLOADING' as const }],
    ['failed to upload', { status: 'FAILED' as const }],
    ['was already processed', { processedAt: new Date() }],
  ])('skips a photo that %s', async (_name, image) => {
    const { deps, saved } = setup({ image });
    expect(await processImage(deps, REF)).toBe('skipped');
    expect(saved).toEqual([]);
  });

  it('refuses to save anything when the stored file is not the size the upload recorded', async () => {
    const { deps, saved, puts } = setup({ stored: 999 });
    await expect(processImage(deps, REF)).rejects.toThrow('999 bytes but 1000');
    expect(saved).toEqual([]);
    expect(puts).toEqual([]);
  });

  it('lets an unexpected failure through, so the queue tries again, and saves nothing', async () => {
    const { deps, saved } = setup({ readerError: new Error('exiftool crashed') });
    await expect(processImage(deps, REF)).rejects.toThrow('exiftool crashed');
    expect(saved).toEqual([]);
  });

  it('removes the copy of the original from the temporary folder, also after a failure', async () => {
    const ok = setup();
    await processImage(ok.deps, REF);
    const bad = setup({ readerError: new Error('boom') });
    await processImage(bad.deps, REF).catch(() => {});
    expect(await readdir(tempRoot)).toEqual([]);
  });
});
