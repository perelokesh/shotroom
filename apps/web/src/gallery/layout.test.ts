import { describe, expect, it } from 'vitest';
import { masonryLayout } from './layout';

const landscape = { width: 3000, height: 2000 };
const portrait = { width: 2000, height: 3000 };
const square = { width: 3000, height: 3000 };
const options = { gap: 10, minColumnWidth: 280, minColumns: 2, maxColumns: 4 };

describe('masonryLayout', () => {
  it('fits as many columns as the width allows, between two and four', () => {
    expect(masonryLayout([], 375, options).columns).toBe(2);
    expect(masonryLayout([], 900, options).columns).toBe(3);
    expect(masonryLayout([], 1400, options).columns).toBe(4);
    expect(masonryLayout([], 3000, options).columns).toBe(4);
  });

  it('keeps every photo at its own proportions', () => {
    const { tiles } = masonryLayout([landscape, portrait, square], 920, options);
    expect(tiles.map((tile) => [tile.width, tile.height])).toEqual([
      [300, 200],
      [300, 450],
      [300, 300],
    ]);
  });

  it('puts each photo in the shortest column, so the order reads left to right', () => {
    const { tiles, height } = masonryLayout(
      [landscape, portrait, landscape, square, portrait, landscape],
      920,
      options,
    );
    expect(tiles.map((tile) => [tile.x, tile.y])).toEqual([
      [0, 0],
      [310, 0],
      [620, 0],
      [0, 210],
      [620, 210],
      [310, 460],
    ]);
    // Column bottoms: 510, 660, 660. The grid ends at the tallest.
    expect(height).toBe(660);
  });

  it('treats a photo of unknown size as a landscape', () => {
    const { tiles } = masonryLayout([{ width: null, height: null }], 920, options);
    expect(tiles[0]?.height).toBe(200);
  });
});
