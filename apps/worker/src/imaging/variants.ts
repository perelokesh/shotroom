import { PREVIEW_MAX_EDGE, THUMBNAIL_MAX_EDGE } from '@shotroom/shared';
import sharp from 'sharp';
import { turnFor } from './orientation';

/** One finished JPEG and its size in pixels. */
export interface Copy {
  buffer: Buffer;
  width: number;
  height: number;
}

export interface Copies {
  preview: Copy;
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
  const own = (await sharp(input, { failOn: 'none' }).metadata()).orientation;

  let picture = sharp(input, { failOn: 'none' });
  if (own === undefined && rawOrientation !== null) {
    const turn = turnFor(rawOrientation);
    if (turn.flop) picture = picture.flop();
    if (turn.rotate) picture = picture.rotate(turn.rotate);
  } else {
    picture = picture.rotate(); // follows the picture's own orientation number, if it has one
  }

  const preview = await picture
    .resize({
      width: PREVIEW_MAX_EDGE,
      height: PREVIEW_MAX_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 80, progressive: true })
    .toBuffer({ resolveWithObject: true });

  // The thumbnail is made from the preview: far less to decode, and the same upright picture.
  const thumbnail = await sharp(preview.data)
    .resize({
      width: THUMBNAIL_MAX_EDGE,
      height: THUMBNAIL_MAX_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 75, progressive: true })
    .toBuffer({ resolveWithObject: true });

  return {
    preview: { buffer: preview.data, width: preview.info.width, height: preview.info.height },
    thumbnail: {
      buffer: thumbnail.data,
      width: thumbnail.info.width,
      height: thumbnail.info.height,
    },
  };
}
