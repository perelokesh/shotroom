import { PREVIEW_MAX_EDGE, THUMBNAIL_MAX_EDGE } from '@shotroom/shared';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { makeCopies } from './variants';

async function jpeg(width: number, height: number, orientation?: number) {
  let image = sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 120, b: 60 } },
  }).jpeg();
  if (orientation) image = image.withMetadata({ orientation });
  return image.toBuffer();
}

describe('makeCopies', () => {
  it('makes a preview and a thumbnail no larger than their limits, keeping the shape', async () => {
    const { preview, thumbnail } = await makeCopies(await jpeg(6000, 4000), null);
    expect([preview.width, preview.height]).toEqual([PREVIEW_MAX_EDGE, 1365]);
    expect([thumbnail.width, thumbnail.height]).toEqual([THUMBNAIL_MAX_EDGE, 320]);
    expect((await sharp(preview.buffer).metadata()).format).toBe('jpeg');
  });

  it('does not enlarge a small picture', async () => {
    const { preview, thumbnail } = await makeCopies(await jpeg(300, 200), null);
    expect([preview.width, preview.height]).toEqual([300, 200]);
    expect([thumbnail.width, thumbnail.height]).toEqual([300, 200]);
  });

  it('turns a picture upright by its own orientation number', async () => {
    const { preview } = await makeCopies(await jpeg(3000, 2000, 6), null);
    expect([preview.width, preview.height]).toEqual([1365, PREVIEW_MAX_EDGE]);
  });

  it('uses the RAW file orientation when the picture has none of its own', async () => {
    const { preview } = await makeCopies(await jpeg(3000, 2000), 6);
    expect([preview.width, preview.height]).toEqual([1365, PREVIEW_MAX_EDGE]);
  });

  it('trusts the picture over the RAW file when the picture has an orientation', async () => {
    // The picture says "already upright" (1), so the RAW file's 6 must not turn it a second time.
    const { preview } = await makeCopies(await jpeg(3000, 2000, 1), 6);
    expect([preview.width, preview.height]).toEqual([PREVIEW_MAX_EDGE, 1365]);
  });

  it('carries no camera data, so no location leaves the original file', async () => {
    const { preview, thumbnail } = await makeCopies(await jpeg(3000, 2000, 6), null);
    for (const copy of [preview, thumbnail]) {
      const meta = await sharp(copy.buffer).metadata();
      expect(meta.exif).toBeUndefined();
      expect(meta.orientation).toBeUndefined();
    }
  });

  it('rejects something that is not a picture', async () => {
    await expect(makeCopies(Buffer.from('not a picture at all'), null)).rejects.toThrow();
  });
});
