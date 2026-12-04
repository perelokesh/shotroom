import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { swapsSides, turnFor } from './orientation';

/** A 3 by 2 picture whose six pixels are all different, so every turn and mirror shows. */
const PIXELS = Buffer.from([
  255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0, 0, 255, 255, 255, 0, 255,
]);

async function plainJpeg() {
  return sharp(PIXELS, { raw: { width: 3, height: 2, channels: 3 } })
    .jpeg({ quality: 100, chromaSubsampling: '4:4:4' })
    .toBuffer();
}

async function pixelsOf(image: ReturnType<typeof sharp>) {
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  return `${info.width}x${info.height}:${[...data].map((v) => Math.round(v / 64)).join(',')}`;
}

describe('turnFor', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    'gives the same picture as sharp does for orientation %i',
    async (orientation) => {
      const plain = await plainJpeg();
      const tagged = await sharp(plain)
        .withMetadata({ orientation })
        .jpeg({ quality: 100, chromaSubsampling: '4:4:4' })
        .toBuffer();
      const expected = await pixelsOf(sharp(tagged).rotate());

      const turn = turnFor(orientation);
      let ours = sharp(plain);
      if (turn.flop) ours = ours.flop();
      if (turn.rotate) ours = ours.rotate(turn.rotate);

      expect(await pixelsOf(ours)).toBe(expected);
    },
  );

  it('leaves a missing or unknown orientation as it is', () => {
    expect(turnFor(null)).toEqual({ flop: false, rotate: 0 });
    expect(turnFor(undefined)).toEqual({ flop: false, rotate: 0 });
    expect(turnFor(99)).toEqual({ flop: false, rotate: 0 });
  });
});

describe('swapsSides', () => {
  it('is true only for the sideways orientations', () => {
    expect([1, 2, 3, 4].map((n) => swapsSides(n))).toEqual([false, false, false, false]);
    expect([5, 6, 7, 8].map((n) => swapsSides(n))).toEqual([true, true, true, true]);
    expect(swapsSides(null)).toBe(false);
  });
});
