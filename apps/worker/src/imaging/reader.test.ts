import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ExifTool } from 'exiftool-vendored';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  NO_PREVIEW_PROBLEM,
  UNREADABLE_PROBLEM,
  createImageReader,
  smallPreviewProblem,
  wallClockTime,
  type ImageReader,
} from './reader';

let folder: string;
let reader: ImageReader;
let writer: ExifTool;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'shotroom-reader-'));
  reader = createImageReader();
  writer = new ExifTool({ maxProcs: 1 });
});

afterAll(async () => {
  await reader.close();
  await writer.end();
  await rm(folder, { recursive: true, force: true });
});

async function jpegFile(name: string, args: string[] = []) {
  const path = join(folder, name);
  await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#c84' } })
    .jpeg()
    .toFile(path);
  await writer.write(path, {}, [...args, '-overwrite_original']);
  return path;
}

/**
 * A RAW stand-in: a TIFF container (as most RAW formats are) with the extension of a real RAW format,
 * and, when asked, a finished JPEG stored where cameras keep it. (The default TIFF has a JPEG strip
 * that ExifTool can swap for our picture. The uncompressed TIFF has no such slot, so nothing is inside.)
 */
async function rawFile(
  name: string,
  withPreview: boolean,
  previewSize = { width: 3000, height: 2000 },
) {
  const path = join(folder, name);
  const container = await sharp({
    create: { width: 300, height: 200, channels: 3, background: '#888' },
  })
    .tiff(withPreview ? {} : { compression: 'none' })
    .toBuffer();
  await writeFile(path, container);
  const args = ['-DateTimeOriginal=2024:03:09 14:05:06', '-Orientation#=6', '-overwrite_original'];
  if (withPreview) {
    const picture = join(folder, `${name}.preview.jpg`);
    await sharp({ create: { ...previewSize, channels: 3, background: '#c84' } })
      .jpeg()
      .toFile(picture);
    args.unshift(`-PreviewImage<=${picture}`);
  }
  await writer.write(path, {}, args);
  return path;
}

describe('wallClockTime', () => {
  it('reads the numbers the camera wrote as if they were UTC', () => {
    const date = wallClockTime({ year: 2024, month: 3, day: 9, hour: 14, minute: 5, second: 6.4 });
    expect(date?.toISOString()).toBe('2024-03-09T14:05:06.000Z');
  });

  it('returns null for anything that is not a date', () => {
    expect(wallClockTime(undefined)).toBeNull();
    expect(wallClockTime('2024:03:09')).toBeNull();
    expect(wallClockTime({ year: 2024 })).toBeNull();
  });
});

describe('createImageReader', () => {
  it('reads a JPEG: size as it is meant to be seen, capture time, and both copies', async () => {
    const path = await jpegFile('shot.jpg', [
      '-DateTimeOriginal=2024:03:09 14:05:06',
      '-Orientation#=6',
    ]);
    const result = await reader.read(path, 'JPEG');
    expect(result.problem).toBeNull();
    expect([result.width, result.height]).toEqual([2000, 3000]);
    expect(result.takenAt?.toISOString()).toBe('2024-03-09T14:05:06.000Z');
    expect([result.copies?.preview.width, result.copies?.preview.height]).toEqual([1365, 2048]);
  });

  it('reads a RAW file by the largest picture inside it, turned upright by the RAW orientation', async () => {
    const result = await reader.read(await rawFile('shot.dng', true), 'RAW');
    expect(result.problem).toBeNull();
    expect(result.takenAt?.toISOString()).toBe('2024-03-09T14:05:06.000Z');
    expect([result.copies?.preview.width, result.copies?.preview.height]).toEqual([1365, 2048]);
    expect([result.copies?.thumbnail.width, result.copies?.thumbnail.height]).toEqual([320, 480]);
  });

  it('makes copies but warns when a RAW file only has a small picture inside', async () => {
    const result = await reader.read(
      await rawFile('tiny.dng', true, { width: 160, height: 120 }),
      'RAW',
    );
    expect(result.copies).not.toBeNull();
    expect(result.problem).toBe(smallPreviewProblem(160));
  });

  it('turns a Display P3 photo into sRGB without shifting its colours', async () => {
    // Pure sRGB red, saved as a P3 file: the numbers in the file change, the colour does not.
    const path = join(folder, 'p3.jpg');
    await sharp({ create: { width: 600, height: 400, channels: 3, background: '#ff0000' } })
      .withIccProfile('p3')
      .jpeg({ quality: 95 })
      .toFile(path);
    const inFile = (await sharp(path).keepIccProfile().raw().toBuffer()).subarray(0, 3);
    expect(inFile[0]).toBeLessThan(245); // P3 needs less red to make the same red
    const result = await reader.read(path, 'JPEG');
    const preview = sharp(result.copies!.preview.buffer);
    const meta = await preview.metadata();
    expect(meta.space).toBe('srgb');
    const [r, g, b] = (await preview.raw().toBuffer()).subarray(0, 3);
    expect(r).toBeGreaterThan(245);
    expect(g).toBeLessThan(12);
    expect(b).toBeLessThan(12);
  });

  it('says so, and still reads the date, when a RAW file has no preview inside', async () => {
    const result = await reader.read(await rawFile('empty.dng', false), 'RAW');
    expect(result.copies).toBeNull();
    expect(result.problem).toBe(NO_PREVIEW_PROBLEM);
    expect(result.takenAt?.toISOString()).toBe('2024-03-09T14:05:06.000Z');
  });

  it('reads an iPhone HEIC photo, which sharp alone cannot decode', async () => {
    // A 1600×1200 red picture, saved as HEIC by macOS (`sips -s format heic`).
    const path = fileURLToPath(new URL('./fixtures/red.heic', import.meta.url));
    const analysis = await reader.read(path, 'HEIC');
    expect(analysis.problem).toBeNull();
    expect(analysis).toMatchObject({ width: 1600, height: 1200 });
    const preview = analysis.copies!.preview;
    expect(preview.width).toBe(1600);
    const { data } = await sharp(preview.buffer).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBeGreaterThan(180);
    expect(data[1]).toBeLessThan(70);
    expect(await reader.source(path, 'HEIC')).toMatchObject({ rawOrientation: null });
  });

  it('says so when a file is not a photo at all', async () => {
    const path = join(folder, 'garbage.arw');
    await writeFile(path, Buffer.alloc(5000, 7));
    const result = await reader.read(path, 'RAW');
    expect(result.copies).toBeNull();
    expect(result.problem).toBe(UNREADABLE_PROBLEM);
  });

  it('says so when a JPEG is damaged', async () => {
    const path = join(folder, 'damaged.jpg');
    await writeFile(path, Buffer.from('this is not really a jpeg'));
    const result = await reader.read(path, 'JPEG');
    expect(result.copies).toBeNull();
    expect(result.problem).toBe(UNREADABLE_PROBLEM);
  });
});
