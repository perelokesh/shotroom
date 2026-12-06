import {
  GRID_MAX_EDGE,
  GRID_QUALITY,
  JPEG_COPY_QUALITY,
  PREVIEW_MAX_EDGE,
  THUMBNAIL_MAX_EDGE,
  WEB_COPY_MAX_EDGE,
  WEB_COPY_QUALITY,
} from '@shotroom/shared';
import sharp from 'sharp';
import { turnFor } from './orientation';

/** One finished picture, its format and its size in pixels. */
export interface Copy {
  buffer: Buffer;
  /** JPEG for what may be saved or opened elsewhere; WebP for what only a page shows. */
  contentType: 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
}

/** The file extension for a copy's format. */
export function extensionFor(copy: Pick<Copy, 'contentType'>): 'jpg' | 'webp' {
  return copy.contentType === 'image/webp' ? 'webp' : 'jpg';
}

export interface Copies {
  preview: Copy;
  grid: Copy;
  thumbnail: Copy;
}

/**
 * Makes the two copies a studio looks at: a preview (long side at most PREVIEW_MAX_EDGE) and a
 * thumbnail (at most THUMBNAIL_MAX_EDGE). Both are upright, sRGB JPEGs and carry no camera data,
 * so the place where a photo was taken never leaves the original file. Small pictures are not enlarged.
 *
 * `input` is a file path (a JPEG original, read straight from disk) or the bytes of the picture that
 * was found inside a RAW file. `rawOrientation` is the RAW file's orientation number, used only when
 * the picture has no orientation of its own, which is how most RAW previews arrive.
 */
export async function makeCopies(
  input: Buffer | string,
  rawOrientation: number | null,
): Promise<Copies> {
  const picture = await upright(input, rawOrientation);
  const preview = await picture
    .resize({
      width: PREVIEW_MAX_EDGE,
      height: PREVIEW_MAX_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 80, progressive: true })
    .toBuffer({ resolveWithObject: true });

  // The grid image and the thumbnail are made from the preview: far less to decode, the same upright picture.
  const grid = await gridImage(preview.data);
  const thumbnail = await sharp(preview.data)
    .resize({
      width: THUMBNAIL_MAX_EDGE,
      height: THUMBNAIL_MAX_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    // WebP: about a third smaller than a JPEG that looks the same, and every current browser shows it.
    .webp({ quality: 75 })
    .toBuffer({ resolveWithObject: true });

  return {
    preview: {
      buffer: preview.data,
      contentType: 'image/jpeg',
      width: preview.info.width,
      height: preview.info.height,
    },
    grid,
    thumbnail: {
      buffer: thumbnail.data,
      contentType: 'image/webp',
      width: thumbnail.info.width,
      height: thumbnail.info.height,
    },
  };
}

/** The client gallery's grid image (long side at most GRID_MAX_EDGE) from an upright picture. */
export async function gridImage(upright: Buffer): Promise<Copy> {
  const result = await sharp(upright)
    .resize({
      width: GRID_MAX_EDGE,
      height: GRID_MAX_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: GRID_QUALITY })
    .toBuffer({ resolveWithObject: true });
  return {
    buffer: result.data,
    contentType: 'image/webp',
    width: result.info.width,
    height: result.info.height,
  };
}

/**
 * A sharp pipeline that turns the picture upright. `rawOrientation` (the RAW file's orientation) is
 * used only when the picture has no orientation of its own, which is how most RAW previews arrive.
 */
async function upright(input: Buffer | string, rawOrientation: number | null) {
  const own = (await sharp(input, { failOn: 'none' }).metadata()).orientation;
  let picture = sharp(input, { failOn: 'none' });
  if (own === undefined && rawOrientation !== null) {
    const turn = turnFor(rawOrientation);
    if (turn.flop) picture = picture.flop();
    if (turn.rotate) picture = picture.rotate(turn.rotate);
  } else {
    picture = picture.rotate(); // follows the picture's own orientation number, if it has one
  }
  return picture;
}

/**
 * A copy a client downloads. JPEG_COPY keeps every pixel (quality 90, full colour detail, so a print
 * shows no difference); WEB_COPY is at most WEB_COPY_MAX_EDGE on its longest side. Both are upright
 * sRGB JPEGs without camera data, like the preview, so no location leaves the original.
 */
export async function makeDownloadCopy(
  input: Buffer | string,
  rawOrientation: number | null,
  kind: 'JPEG_COPY' | 'WEB_COPY',
): Promise<Copy> {
  let picture = await upright(input, rawOrientation);
  if (kind === 'WEB_COPY') {
    picture = picture.resize({
      width: WEB_COPY_MAX_EDGE,
      height: WEB_COPY_MAX_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    });
  }
  const result = await picture
    .jpeg({
      quality: kind === 'JPEG_COPY' ? JPEG_COPY_QUALITY : WEB_COPY_QUALITY,
      chromaSubsampling: kind === 'JPEG_COPY' ? '4:4:4' : '4:2:0',
      progressive: true,
    })
    .toBuffer({ resolveWithObject: true });
  return {
    buffer: result.data,
    contentType: 'image/jpeg',
    width: result.info.width,
    height: result.info.height,
  };
}
