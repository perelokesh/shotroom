import type { UploadImageKind } from '@shotroom/shared';
import { readFile } from 'node:fs/promises';
import { ExifTool } from 'exiftool-vendored';
import decodeHeic from 'heic-decode';
import sharp from 'sharp';
import { swapsSides } from './orientation';
import { makeCopies, type Copies } from './variants';

/** What the worker learned about one original file. */
export interface Analysis {
  /** Pixels as the photo is meant to be seen (upright). Null when the file does not say. */
  width: number | null;
  height: number | null;
  /** The camera's clock as written, read as if it were UTC (there is no time zone to trust). */
  takenAt: Date | null;
  /** The two copies, or null when they could not be made (then `problem` says why). */
  copies: Copies | null;
  /** A sentence a person can read. Null when everything worked. */
  problem: string | null;
}

/** The picture to make copies from, and the RAW file's orientation when it has to be applied. */
export interface PictureSource {
  input: Buffer | string;
  rawOrientation: number | null;
}

export interface ImageReader {
  read(path: string, kind: UploadImageKind): Promise<Analysis>;
  /**
   * The best picture in a file, for download copies: the JPEG itself, the decoded HEIC, or the
   * largest picture that can be decoded inside a RAW file. Null when there is none.
   */
  source(path: string, kind: UploadImageKind): Promise<PictureSource | null>;
  close(): Promise<void>;
}

export const NO_PREVIEW_PROBLEM =
  'This RAW file has no preview inside it, so no thumbnail could be made. The original is safe.';
export const UNREADABLE_PROBLEM =
  'This file could not be read as a photo, so no thumbnail could be made. The original is safe.';

/** Below this many pixels on its longest side, a RAW file's embedded picture is too small to show well. */
export const SMALL_PREVIEW_EDGE = 1000;

/** Said when a RAW file only carries a small picture: the copies exist but are small. */
export function smallPreviewProblem(edge: number): string {
  return `This RAW file only has a small preview inside it (${edge} px), so its copies are small. The original is safe.`;
}

/** The places a RAW file may keep a finished JPEG, best first. ThumbnailImage is the last resort. */
const EMBEDDED_PICTURES = ['JpgFromRaw', 'PreviewImage', 'OtherImage', 'ThumbnailImage'] as const;

/** Every JPEG starts with these three bytes. Some RAW files keep other kinds of data in the same slots. */
function looksLikeJpeg(buffer: Buffer): boolean {
  return buffer.length > 100 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
}

/**
 * The picture of an iPhone HEIC file, as a PNG the rest of the pipeline can read. sharp's own build
 * cannot decode HEVC (a patent-encumbered codec), so libheif in WebAssembly does it. The rotation
 * is already applied. The colour profile is not carried over: Display P3 colours are read as sRGB,
 * which makes copies a little less saturated than the original on wide-gamut screens.
 */
export async function heicPicture(path: string): Promise<Buffer> {
  const { width, height, data } = await decodeHeic({ buffer: await readFile(path) });
  return sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), {
    raw: { width, height, channels: 4 },
  })
    .removeAlpha()
    .png({ compressionLevel: 1 })
    .toBuffer();
}

/** Turns what ExifTool reports into a date that means "this wall-clock time", or null. */
export function wallClockTime(value: unknown): Date | null {
  if (typeof value !== 'object' || value === null) return null;
  const { year, month, day, hour, minute, second } = value as Record<string, unknown>;
  if (typeof year !== 'number' || typeof month !== 'number' || typeof day !== 'number') return null;
  const date = new Date(
    Date.UTC(
      year,
      month - 1,
      day,
      typeof hour === 'number' ? hour : 0,
      typeof minute === 'number' ? minute : 0,
      typeof second === 'number' ? Math.floor(second) : 0,
    ),
  );
  return Number.isNaN(date.getTime()) ? null : date;
}

export function createImageReader(): ImageReader {
  // ExifTool is a separate Perl program. It is kept running between photos because starting it is slow.
  const exiftool = new ExifTool({ maxProcs: 2, taskTimeoutMillis: 60_000 });

  /** Every JPEG found inside a RAW file, the largest first. */
  async function embeddedPictures(path: string): Promise<Buffer[]> {
    const found: { buffer: Buffer; pixels: number }[] = [];
    for (const tag of EMBEDDED_PICTURES) {
      const buffer = await exiftool.extractBinaryTagToBuffer(tag, path).catch(() => null);
      if (!buffer || !looksLikeJpeg(buffer)) continue;
      const meta = await sharp(buffer, { failOn: 'none' })
        .metadata()
        .catch(() => null);
      const pixels = (meta?.width ?? 0) * (meta?.height ?? 0);
      if (pixels > 0) found.push({ buffer, pixels });
    }
    return found.sort((a, b) => b.pixels - a.pixels).map((picture) => picture.buffer);
  }

  return {
    async read(path, kind) {
      const tags = await exiftool.read(path).catch(() => null);
      if (!tags) {
        return {
          width: null,
          height: null,
          takenAt: null,
          copies: null,
          problem: UNREADABLE_PROBLEM,
        };
      }

      // ExifTool names the real kind of the file, whatever its extension says. A photo is always an image.
      const mime = typeof tags.MIMEType === 'string' ? tags.MIMEType : '';
      if (!mime.startsWith('image/')) {
        return {
          width: null,
          height: null,
          takenAt: null,
          copies: null,
          problem: UNREADABLE_PROBLEM,
        };
      }

      const orientation = typeof tags.Orientation === 'number' ? tags.Orientation : null;
      const sideways = swapsSides(orientation);
      const rawWidth = typeof tags.ImageWidth === 'number' ? tags.ImageWidth : null;
      const rawHeight = typeof tags.ImageHeight === 'number' ? tags.ImageHeight : null;
      const base = {
        width: sideways ? rawHeight : rawWidth,
        height: sideways ? rawWidth : rawHeight,
        takenAt: wallClockTime(tags.DateTimeOriginal) ?? wallClockTime(tags.CreateDate),
      };

      try {
        if (kind === 'JPEG') {
          return { ...base, copies: await makeCopies(path, null), problem: null };
        }
        if (kind === 'HEIC') {
          return {
            ...base,
            copies: await makeCopies(await heicPicture(path), null),
            problem: null,
          };
        }
        const pictures = await embeddedPictures(path);
        if (pictures.length === 0) return { ...base, copies: null, problem: NO_PREVIEW_PROBLEM };
        // Use the largest picture that can be decoded. A damaged one must not hide a good one.
        for (const picture of pictures) {
          const copies = await makeCopies(picture, orientation).catch(() => null);
          if (!copies) continue;
          const edge = Math.max(copies.preview.width, copies.preview.height);
          return {
            ...base,
            copies,
            problem: edge < SMALL_PREVIEW_EDGE ? smallPreviewProblem(edge) : null,
          };
        }
        return { ...base, copies: null, problem: UNREADABLE_PROBLEM };
      } catch {
        // The picture could not be decoded. It is not a reason to lose the hash or to try again.
        return { ...base, copies: null, problem: UNREADABLE_PROBLEM };
      }
    },

    async source(path, kind) {
      if (kind === 'JPEG') return { input: path, rawOrientation: null };
      if (kind === 'HEIC') {
        const picture = await heicPicture(path).catch(() => null);
        return picture ? { input: picture, rawOrientation: null } : null;
      }
      const tags = await exiftool.read(path).catch(() => null);
      const orientation = typeof tags?.Orientation === 'number' ? tags.Orientation : null;
      for (const picture of await embeddedPictures(path)) {
        const decodable = await sharp(picture)
          .stats()
          .then(() => true)
          .catch(() => false);
        if (decodable) return { input: picture, rawOrientation: orientation };
      }
      return null;
    },

    async close() {
      await exiftool.end();
    },
  };
}
