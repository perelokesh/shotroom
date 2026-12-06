/** Where one photo sits in the gallery, in pixels from the top left of the grid. */
export interface Placed {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MasonryLayout {
  columns: number;
  columnWidth: number;
  tiles: Placed[];
  /** Height of the whole grid. */
  height: number;
}

export interface MasonryOptions {
  gap: number;
  /** A column is never narrower than this; fewer columns are used instead. */
  minColumnWidth: number;
  minColumns: number;
  maxColumns: number;
}

export const GALLERY_LAYOUT: MasonryOptions = {
  gap: 12,
  minColumnWidth: 280,
  minColumns: 2,
  maxColumns: 4,
};

/**
 * Lays photos out in columns, each at its own proportions, so landscapes, portraits and squares make
 * an uneven, lively grid. Each photo goes into the column that is shortest at that moment, so photos
 * stay in the studio's order from left to right, the way people read, and the columns end close
 * together. A photo whose size is unknown is treated as a 3:2 landscape.
 */
export function masonryLayout(
  photos: readonly { width: number | null; height: number | null }[],
  containerWidth: number,
  options: MasonryOptions = GALLERY_LAYOUT,
): MasonryLayout {
  const { gap, minColumnWidth, minColumns, maxColumns } = options;
  const fit = Math.floor((containerWidth + gap) / (minColumnWidth + gap));
  const columns = Math.max(minColumns, Math.min(maxColumns, fit));
  const columnWidth = Math.max(0, (containerWidth - gap * (columns - 1)) / columns);
  const bottoms = Array.from({ length: columns }, () => 0);

  const tiles = photos.map((photo) => {
    const ratio = photo.width && photo.height ? photo.height / photo.width : 2 / 3;
    const height = Math.round(columnWidth * ratio);
    let column = 0;
    for (let index = 1; index < columns; index++) {
      if (bottoms[index]! < bottoms[column]!) column = index;
    }
    const y = bottoms[column]!;
    bottoms[column] = y + height + gap;
    return {
      x: Math.round(column * (columnWidth + gap)),
      y,
      width: Math.round(columnWidth),
      height,
    };
  });

  return {
    columns,
    columnWidth,
    tiles,
    height: Math.max(0, ...bottoms.map((bottom) => bottom - gap)),
  };
}
