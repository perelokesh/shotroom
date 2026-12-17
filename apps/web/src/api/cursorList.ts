/** One page of a cursor-paged list, as the API sends it. `nextCursor` is null on the last page. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** A list the API sends in one go, as a single page. */
export function onePage<T>(items: T[]): Page<T> {
  return { items, nextCursor: null };
}

/** Adds a further page after the items already shown, skipping any that are there already. */
export function appendPage<T>(
  loaded: readonly T[],
  page: readonly T[],
  idOf: (item: T) => string,
): T[] {
  const known = new Set(loaded.map(idOf));
  return [...loaded, ...page.filter((item) => !known.has(idOf(item)))];
}

/**
 * A fresh first page replaces what was shown, unless a merge rule keeps the pages further down
 * (the library does: new photos appear at the top and the studio keeps its place).
 */
export function freshFirstPage<T>(
  fresh: Page<T>,
  loaded: Page<T> | null,
  merge?: (fresh: Page<T>, loaded: Page<T>) => Page<T>,
): Page<T> {
  return loaded && merge ? merge(fresh, loaded) : fresh;
}

/**
 * Reads every page after `from` (for Select all) and returns the whole list. `load` is called once
 * per page, in order.
 */
export async function loadRemaining<T>(
  from: Page<T>,
  load: (cursor: string) => Promise<Page<T>>,
  idOf: (item: T) => string,
): Promise<Page<T>> {
  let items = from.items;
  let cursor = from.nextCursor;
  while (cursor) {
    const page = await load(cursor);
    items = appendPage(items, page.items, idOf);
    cursor = page.nextCursor;
  }
  return { items, nextCursor: null };
}
