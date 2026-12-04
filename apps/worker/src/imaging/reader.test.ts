import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExifTool } from 'exiftool-vendored';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  NO_PREVIEW_PROBLEM,
  UNREADABLE_PROBLEM,
  createImageReader,
  wallClockTime,
  type ImageReader,
} from './reader';

let folder: string;
let reader: ImageReader;
let writer: ExifTool;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'shootroom-reader-'));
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
async function rawFile(name: string, withPreview: boolean) {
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
    await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#c84' } })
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

  it('says so, and still reads the date, when a RAW file has no preview inside', async () => {
    const result = await reader.read(await rawFile('empty.dng', false), 'RAW');
    expect(result.copies).toBeNull();
    expect(result.problem).toBe(NO_PREVIEW_PROBLEM);
    expect(result.takenAt?.toISOString()).toBe('2024-03-09T14:05:06.000Z');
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
