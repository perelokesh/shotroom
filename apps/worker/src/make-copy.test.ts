import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ImageReader, PictureSource } from './imaging/reader';
import { makeCopy, type CopyRepo, type CopyTarget } from './make-copy';
import type { Files } from './process-image';

const TARGET: CopyTarget = {
  imageId: 'img-1',
  companyId: 'co-1',
  kind: 'RAW',
  original: { storageKey: 'c/co-1/i/img-1/original.cr3', bytes: 1000 },
  preview: { storageKey: 'c/co-1/i/img-1/preview.jpg', bytes: 1000 },
  existing: [],
};

let tempRoot: string;
beforeEach(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'shotroom-copy-test-'));
});
afterEach(async () => {
  await rm(tempRoot, { recursive: true, force: true });
});

async function picture(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: '#c84' } })
    .jpeg()
    .toBuffer();
}

function setup(
  options: {
    target?: Partial<CopyTarget> | null;
    source?: PictureSource | null;
    stored?: number;
    /** Bytes the fake storage writes when a file is downloaded. */
    file?: Buffer;
  } = {},
) {
  const saved: Parameters<CopyRepo['saveCopy']>[0][] = [];
  const puts: { key: string; body: Buffer }[] = [];
  const repo: CopyRepo = {
    findForCopy: async () => (options.target === null ? null : { ...TARGET, ...options.target }),
    saveCopy: async (input) => {
      saved.push(input);
    },
  };
  const files: Files = {
    download: async (_key, path) => {
      if (options.file) await writeFile(path, options.file);
      return { bytes: options.stored ?? 1000, sha256: 'abc' };
    },
    put: async (key, body) => {
      puts.push({ key, body });
    },
  };
  const reader: ImageReader = {
    read: async () => {
      throw new Error('not used');
    },
    source: async () => (options.source === undefined ? null : options.source),
    close: async () => {},
  };
  return { deps: { repo, files, reader, tempRoot }, saved, puts };
}

const REF = { companyId: 'co-1', imageId: 'img-1' };

describe('makeCopy', () => {
  it('makes a grid image from the stored preview, 1080 px on its longest side', async () => {
    const preview = await picture(1365, 2048);
    const { deps, saved, puts } = setup({
      target: {
        preview: { storageKey: 'c/co-1/i/img-1/preview.jpg', bytes: preview.length },
      },
      file: preview,
      stored: preview.length,
    });
    expect(await makeCopy(deps, REF, 'GRID')).toBe('made');
    expect(puts[0]?.key).toBe('c/co-1/i/img-1/grid.webp');
    expect(saved[0]).toMatchObject({ kind: 'GRID', width: 720, height: 1080 });
  });

  it('cannot make a grid image for a photo without a preview', async () => {
    const { deps, puts } = setup({ target: { preview: null } });
    expect(await makeCopy(deps, REF, 'GRID')).toBe('unavailable');
    expect(puts).toEqual([]);
  });

  it('makes a full-size JPEG copy, upright, and saves where it is', async () => {
    const { deps, saved, puts } = setup({
      source: { input: await picture(6000, 4000), rawOrientation: 6 },
    });
    expect(await makeCopy(deps, REF, 'JPEG_COPY')).toBe('made');
    expect(puts[0]?.key).toBe('c/co-1/i/img-1/jpeg-copy.jpg');
    const meta = await sharp(puts[0]!.body).metadata();
    expect([meta.width, meta.height]).toEqual([4000, 6000]);
    expect(meta.exif).toBeUndefined();
    expect(saved[0]).toMatchObject({ kind: 'JPEG_COPY', width: 4000, height: 6000 });
  });

  it('makes a web copy no larger than 3200 px on its longest side', async () => {
    const { deps, saved } = setup({
      source: { input: await picture(6000, 4000), rawOrientation: null },
    });
    expect(await makeCopy(deps, REF, 'WEB_COPY')).toBe('made');
    expect(saved[0]).toMatchObject({
      kind: 'WEB_COPY',
      storageKey: 'c/co-1/i/img-1/web-copy.jpg',
      width: 3200,
      height: 2133,
    });
  });

  it('skips a copy that exists, and a photo that is gone', async () => {
    expect(
      await makeCopy(setup({ target: { existing: ['WEB_COPY'] } }).deps, REF, 'WEB_COPY'),
    ).toBe('skipped');
    expect(await makeCopy(setup({ target: null }).deps, REF, 'WEB_COPY')).toBe('skipped');
  });

  it('says unavailable when the file has no picture to work from', async () => {
    const { deps, puts } = setup({ source: null });
    expect(await makeCopy(deps, REF, 'JPEG_COPY')).toBe('unavailable');
    expect(puts).toEqual([]);
  });

  it('throws when the stored original is not the size it should be, and cleans up', async () => {
    const { deps } = setup({ stored: 10 });
    await expect(makeCopy(deps, REF, 'JPEG_COPY')).rejects.toThrow('1000 were expected');
    expect(await readdir(tempRoot)).toEqual([]);
  });
});
