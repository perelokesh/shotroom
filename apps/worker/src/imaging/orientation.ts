/**
 * Cameras do not turn the picture when you hold them sideways. They write a number (1 to 8, the EXIF
 * "orientation") and leave the turning to whoever shows the photo. These are the moves that put each
 * number upright. The table was checked against sharp's own handling of the number, pixel by pixel
 * (see orientation.test.ts). A mirror move, when there is one, comes before the turn.
 */
export interface Turn {
  /** Mirror left to right first. */
  flop: boolean;
  /** Then turn clockwise by this many degrees. */
  rotate: 0 | 90 | 180 | 270;
}

const TURNS: Record<number, Turn> = {
  1: { flop: false, rotate: 0 },
  2: { flop: true, rotate: 0 },
  3: { flop: false, rotate: 180 },
  4: { flop: true, rotate: 180 },
  5: { flop: true, rotate: 270 },
  6: { flop: false, rotate: 90 },
  7: { flop: true, rotate: 90 },
  8: { flop: false, rotate: 270 },
};

/** The moves for an orientation number. Anything that is not 1 to 8 means "leave it as it is". */
export function turnFor(orientation: number | null | undefined): Turn {
  return (orientation !== null && orientation !== undefined && TURNS[orientation]) || TURNS[1]!;
}

/** True when turning the picture swaps its width and height (orientations 5 to 8). */
export function swapsSides(orientation: number | null | undefined): boolean {
  return orientation !== null && orientation !== undefined && orientation >= 5 && orientation <= 8;
}
