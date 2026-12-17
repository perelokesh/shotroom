import type { LibraryPhoto } from '@shotroom/shared';
import { describe, expect, it } from 'vitest';
import {
  countGroups,
  formatDimensions,
  formatTakenAt,
  inChunks,
  isSelectable,
  keepAddresses,
  mergeTiles,
  pendingIds,
  replacePhotos,
  withFreshFirstPage,
  tileGroup,
  tileMessage,
  uploadMessage,
  uploadTotals,
  type KnownAddresses,
  type LocalUpload,
} from './photos';

function photo(changes: Partial<LibraryPhoto> = {}): LibraryPhoto {
  return {
    id: 'a',
    originalFilename: 'a.jpg',
    kind: 'JPEG',
    status: 'UPLOADED',
    bytes: 1000,
    createdAt: '2024-03-09T10:00:00.000Z',
    deletedAt: null,
    previewState: 'READY',
    width: 6000,
    height: 4000,
    takenAt: null,
    sha256: null,
    thumbnailUrl: 'http://s/t?sig=1',
    previewUrl: 'http://s/p?sig=1',
    problem: null,
    duplicateOf: null,
    tags: [],
    project: { id: 'p1', name: 'Priya & Arjun' },
    eventId: null,
    ...changes,
  };
}

describe('pendingIds', () => {
  it('names only uploaded photos that wait for their preview', () => {
    expect(
      pendingIds([
        photo({ id: 'wait', previewState: 'PENDING' }),
        photo({ id: 'ready' }),
        photo({ id: 'sending', status: 'UPLOADING', previewState: 'PENDING' }),
        photo({ id: 'failed', status: 'FAILED', previewState: 'UNAVAILABLE' }),
      ]),
    ).toEqual(['wait']);
  });
});

describe('withFreshFirstPage', () => {
  const at = (id: string, minute: number) =>
    photo({ id, createdAt: `2026-12-06T10:${String(minute).padStart(2, '0')}:00.000Z` });

  it('puts new photos on top and keeps the older pages already loaded', () => {
    const loaded = { items: [at('c', 3), at('b', 2), at('a', 1)], nextCursor: 'after-a' };
    const fresh = { items: [at('d', 4), at('c', 3)], nextCursor: 'after-c' };
    const merged = withFreshFirstPage(fresh, loaded);
    expect(merged.items.map((item) => item.id)).toEqual(['d', 'c', 'b', 'a']);
    expect(merged.nextCursor).toBe('after-a');
  });

  it('drops a photo that left the first page range (deleted, or moved to another filter)', () => {
    const loaded = { items: [at('c', 3), at('b', 2)], nextCursor: null };
    const fresh = { items: [at('c', 3)], nextCursor: null };
    expect(withFreshFirstPage(fresh, loaded).items.map((item) => item.id)).toEqual(['c']);
  });
});

describe('replacePhotos', () => {
  it('swaps in the newer copy of a photo and keeps the order', () => {
    const updated = photo({ id: 'b', previewState: 'READY', thumbnailUrl: 'new' });
    const result = replacePhotos(
      [photo({ id: 'a' }), photo({ id: 'b', previewState: 'PENDING' })],
      [updated],
    );
    expect(result.map((item) => item.thumbnailUrl)).toEqual(['http://s/t?sig=1', 'new']);
  });
});

describe('keepAddresses', () => {
  const fresh = () => photo({ thumbnailUrl: 'http://s/t?sig=2', previewUrl: 'http://s/p?sig=2' });

  it('keeps the address a photo already had, so its picture is not loaded twice', () => {
    const known = new Map<string, KnownAddresses>();
    keepAddresses([photo()], known, 0);
    const [again] = keepAddresses([fresh()], known, 60_000);
    expect(again?.thumbnailUrl).toBe('http://s/t?sig=1');
    expect(again?.previewUrl).toBe('http://s/p?sig=1');
  });

  it('takes the new address once the old one is half way to expiring', () => {
    const known = new Map<string, KnownAddresses>();
    keepAddresses([photo()], known, 0);
    const [later] = keepAddresses([fresh()], known, 31 * 60 * 1000);
    expect(later?.thumbnailUrl).toBe('http://s/t?sig=2');
  });

  it('leaves photos without pictures alone', () => {
    const known = new Map<string, KnownAddresses>();
    const waiting = photo({ previewState: 'PENDING', thumbnailUrl: null, previewUrl: null });
    expect(keepAddresses([waiting], known, 0)).toEqual([waiting]);
    expect(known.size).toBe(0);
  });
});

describe('formatTakenAt', () => {
  it('shows the camera clock as written', () => {
    expect(formatTakenAt('2024-03-09T14:05:06')).toBe('9 Mar 2024, 14:05');
    expect(formatTakenAt('2023-12-31T00:00:00')).toBe('31 Dec 2023, 00:00');
  });

  it('returns null when there is nothing to show', () => {
    expect(formatTakenAt(null)).toBeNull();
    expect(formatTakenAt('yesterday')).toBeNull();
    expect(formatTakenAt('2024-13-01T10:00:00')).toBeNull();
  });
});

describe('formatDimensions', () => {
  it('joins width and height', () => {
    expect(formatDimensions(6000, 4000)).toBe('6000 × 4000');
    expect(formatDimensions(null, 4000)).toBeNull();
  });
});

describe('tileMessage', () => {
  it('says nothing when the picture is there', () => {
    expect(tileMessage(photo())).toBeNull();
  });

  it('explains every other state in plain words', () => {
    expect(tileMessage(photo({ status: 'UPLOADING', previewState: 'PENDING' }))).toBe(
      'Not finished. Add the same file to continue',
    );
    expect(tileMessage(photo({ status: 'FAILED', previewState: 'UNAVAILABLE' }))).toBe(
      'Upload failed',
    );
    expect(tileMessage(photo({ previewState: 'PENDING' }))).toBe('Preparing preview…');
    expect(tileMessage(photo({ previewState: 'UNAVAILABLE' }))).toBe('No preview');
  });
});

function upload(changes: Partial<LocalUpload> = {}): LocalUpload {
  return {
    id: 1,
    name: 'a.jpg',
    bytes: 1000,
    kind: 'JPEG',
    status: 'uploading',
    loaded: 0,
    project: { id: 'p1', name: 'Priya & Arjun' },
    ...changes,
  };
}

describe('mergeTiles', () => {
  it("puts this page's uploads first, then the library", () => {
    const tiles = mergeTiles([upload({ imageId: 'new' })], [photo({ id: 'old' })]);
    expect(tiles.map((tile) => tile.type)).toEqual(['upload', 'photo']);
  });

  it('shows a photo that is still uploading here only once, as the upload', () => {
    const tiles = mergeTiles(
      [upload({ imageId: 'a' })],
      [photo({ id: 'a', status: 'UPLOADING', previewState: 'PENDING' })],
    );
    expect(tiles).toHaveLength(1);
    expect(tiles[0]?.type).toBe('upload');
  });

  it('turns a finished upload into its photo once the library lists it', () => {
    const done = upload({ status: 'done', imageId: 'a', loaded: 1000 });
    expect(mergeTiles([done], [])[0]?.type).toBe('upload');
    const tiles = mergeTiles([done], [photo({ id: 'a' })]);
    expect(tiles).toHaveLength(1);
    expect(tiles[0]?.type).toBe('photo');
  });
});

describe('tileGroup and countGroups', () => {
  it('sorts every tile into ready, in progress or needs attention', () => {
    const tiles = mergeTiles(
      [upload({ id: 1 }), upload({ id: 2, status: 'failed' })],
      [
        photo({ id: 'ready' }),
        photo({ id: 'pending', previewState: 'PENDING' }),
        photo({ id: 'no-preview', previewState: 'UNAVAILABLE' }),
        photo({ id: 'failed', status: 'FAILED', previewState: 'UNAVAILABLE' }),
      ],
    );
    expect(tiles.map(tileGroup)).toEqual([
      'processing',
      'attention',
      'ready',
      'processing',
      'attention',
      'attention',
    ]);
    expect(countGroups(tiles)).toEqual({ all: 6, ready: 1, processing: 2, attention: 3 });
  });
});

describe('isSelectable', () => {
  it("allows every library photo, including an unfinished upload, but not this page's uploads", () => {
    const [uploading, ready, unfinished] = mergeTiles(
      [upload()],
      [photo({ id: 'r' }), photo({ id: 'u', status: 'UPLOADING', previewState: 'PENDING' })],
    );
    expect([uploading, ready, unfinished].map((tile) => tile && isSelectable(tile))).toEqual([
      false,
      true,
      true,
    ]);
  });
});

describe('uploadTotals', () => {
  it('counts files by state and progress by bytes', () => {
    expect(
      uploadTotals([
        upload({ id: 1, status: 'done', bytes: 3000, loaded: 0 }),
        upload({ id: 2, status: 'uploading', bytes: 1000, loaded: 500 }),
        upload({ id: 3, status: 'failed', bytes: 1000, loaded: 200 }),
        upload({ id: 4, status: 'waiting', bytes: 5000 }),
      ]),
    ).toEqual({ total: 4, done: 1, failed: 1, active: 2, percent: 37 });
  });

  it('is empty without uploads', () => {
    expect(uploadTotals([])).toEqual({ total: 0, done: 0, failed: 0, active: 0, percent: 0 });
  });
});

describe('uploadMessage', () => {
  it('says where each upload stands', () => {
    expect(uploadMessage(upload({ status: 'waiting' }))).toBe('Waiting…');
    expect(uploadMessage(upload({ loaded: 420 }))).toBe('Uploading… 42%');
    expect(uploadMessage(upload({ status: 'done' }))).toBe('Preparing preview…');
    expect(uploadMessage(upload({ status: 'failed', message: 'Storage refused.' }))).toBe(
      'Storage refused.',
    );
  });
});

describe('inChunks', () => {
  it('splits a list into pieces', () => {
    expect(inChunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(inChunks([], 2)).toEqual([]);
  });
});
