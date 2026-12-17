import { describe, expect, it } from 'vitest';
import { appendPage, freshFirstPage, loadRemaining, onePage } from './cursorList';

const idOf = (item: { id: string }) => item.id;
const items = (...ids: string[]) => ids.map((id) => ({ id }));

describe('cursor lists', () => {
  it('adds a further page without repeating items already shown', () => {
    expect(appendPage(items('a', 'b'), items('b', 'c'), idOf)).toEqual(items('a', 'b', 'c'));
  });

  it('replaces the list with a fresh first page unless a merge keeps the rest', () => {
    const loaded = { items: items('a', 'b', 'c'), nextCursor: null };
    const fresh = { items: items('n', 'a'), nextCursor: 'c1' };
    expect(freshFirstPage(fresh, loaded)).toBe(fresh);
    expect(freshFirstPage(fresh, null, () => loaded)).toBe(fresh);
    expect(freshFirstPage(fresh, loaded, () => loaded)).toBe(loaded);
  });

  it('loads every page left, once each, in order', async () => {
    const asked: string[] = [];
    const pages: Record<string, { items: { id: string }[]; nextCursor: string | null }> = {
      c1: { items: items('c', 'd'), nextCursor: 'c2' },
      c2: { items: items('e'), nextCursor: null },
    };
    const all = await loadRemaining(
      { items: items('a', 'b'), nextCursor: 'c1' },
      async (cursor) => {
        asked.push(cursor);
        return pages[cursor]!;
      },
      idOf,
    );
    expect(asked).toEqual(['c1', 'c2']);
    expect(all).toEqual({ items: items('a', 'b', 'c', 'd', 'e'), nextCursor: null });
    expect(onePage(items('x'))).toEqual({ items: items('x'), nextCursor: null });
  });
});
