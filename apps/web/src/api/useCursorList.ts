import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { appendPage, freshFirstPage, loadRemaining, type Page } from './cursorList';
import { SessionEndedError, errorMessage } from './http';

export interface CursorListOptions<T, P extends Page<T>> {
  /** The list starts again, from an empty screen, whenever this changes (a filter, a project). */
  key: string;
  /** One page. `cursor` is null for the first. */
  load: (cursor: string | null, signal: AbortSignal) => Promise<P>;
  idOf: (item: T) => string;
  /** Sees every page as it arrives, for what comes with it (counts). */
  onPage?: (page: P) => void;
  /** Keeps pages further down when the first page is loaded again. Without it, it replaces them. */
  mergeFirstPage?: (fresh: Page<T>, loaded: Page<T>) => Page<T>;
  /** The login ended while the list was loading. */
  onSessionEnded: () => void;
  /** Said when loading fails without a sentence of its own. */
  fallback?: string;
}

export interface CursorList<T> {
  /** Null until the first page has arrived. */
  items: T[] | null;
  nextCursor: string | null;
  error: string | null;
  loadingMore: boolean;
  /** Changes the shown items in place (a delete, a photo that finished). */
  setItems: (change: (items: T[]) => T[]) => void;
  loadMore: () => Promise<void>;
  /** Loads the first page again. Pages further down stay where mergeFirstPage keeps them. */
  refresh: () => void;
  /** Loads every page left, and returns the whole list. */
  loadAll: () => Promise<T[] | null>;
  /** Put this on an element at the end of the list: the next page loads as it comes into view. */
  sentinel: RefObject<HTMLDivElement | null>;
}

/**
 * The one way the screens show a list the API sends a page at a time. It loads the first page, the
 * next as the end comes into view, everything for Select all, and the first page again on refresh.
 * Lists the API sends in one go (links, clients) are a single page with no cursor.
 */
export function useCursorList<T, P extends Page<T> = Page<T>>(
  options: CursorListOptions<T, P>,
): CursorList<T> {
  const { key, fallback = 'Could not load the list.' } = options;
  const [items, setItemsState] = useState<T[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloads, setReloads] = useState(0);
  const sentinel = useRef<HTMLDivElement | null>(null);
  // The latest options and state, so the effects do not start again on every render.
  const latest = useRef({ options, items, nextCursor, loadingMore });
  useEffect(() => {
    latest.current = { options, items, nextCursor, loadingMore };
  });
  const shownKey = useRef<string | null>(null);

  const failed = useCallback(
    (failure: unknown) => {
      if (failure instanceof SessionEndedError) return latest.current.options.onSessionEnded();
      setError(errorMessage(failure, fallback));
    },
    [fallback],
  );

  // The first page: on start, when the key changes (from scratch), and on refresh (merged).
  useEffect(() => {
    const controller = new AbortController();
    const switched = shownKey.current !== key;
    if (switched) {
      setItemsState(null);
      setNextCursor(null);
    }
    latest.current.options
      .load(null, controller.signal)
      .then((page) => {
        shownKey.current = key;
        latest.current.options.onPage?.(page);
        const { items: loaded, nextCursor: cursor } = latest.current;
        const merged = freshFirstPage(
          { items: page.items, nextCursor: page.nextCursor },
          switched || loaded === null ? null : { items: loaded, nextCursor: cursor },
          latest.current.options.mergeFirstPage,
        );
        setItemsState(merged.items);
        setNextCursor(merged.nextCursor);
        setError(null);
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) failed(failure);
      });
    return () => controller.abort();
  }, [key, reloads, failed]);

  const loadMore = useCallback(async () => {
    const { nextCursor: cursor, loadingMore: busy, options: current } = latest.current;
    if (!cursor || busy) return;
    setLoadingMore(true);
    try {
      const page = await current.load(cursor, new AbortController().signal);
      current.onPage?.(page);
      setItemsState((shown) => appendPage(shown ?? [], page.items, current.idOf));
      setNextCursor(page.nextCursor);
    } catch (failure) {
      failed(failure);
    } finally {
      setLoadingMore(false);
    }
  }, [failed]);

  const loadAll = useCallback(async () => {
    const { items: shown, nextCursor: cursor, options: current } = latest.current;
    try {
      const all = await loadRemaining(
        { items: shown ?? [], nextCursor: cursor },
        async (next) => {
          const page = await current.load(next, new AbortController().signal);
          current.onPage?.(page);
          return page;
        },
        current.idOf,
      );
      setItemsState(all.items);
      setNextCursor(null);
      return all.items;
    } catch (failure) {
      failed(failure);
      return null;
    }
  }, [failed]);

  // The next page loads when the end of the list comes into view.
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !nextCursor || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void loadMore();
      },
      { rootMargin: '800px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [nextCursor, loadMore]);

  const setItems = useCallback(
    (change: (items: T[]) => T[]) => setItemsState((shown) => (shown ? change(shown) : shown)),
    [],
  );
  const refresh = useCallback(() => setReloads((count) => count + 1), []);

  return { items, nextCursor, error, loadingMore, setItems, loadMore, refresh, loadAll, sentinel };
}
