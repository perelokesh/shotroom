import type { ImageListResponse, LibraryCounts, LibraryPhoto, LibraryView } from '@shotroom/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SessionEndedError, errorMessage } from '../api/http';
import { useCursorList } from '../api/useCursorList';
import { fetchLibrary, fetchTags, lookupPhotos } from '../photos/api';
import {
  keepAddresses,
  pendingIds,
  replacePhotos,
  withFreshFirstPage,
  type KnownAddresses,
} from '../photos/photos';

const NO_COUNTS: LibraryCounts = { all: 0, processing: 0, attention: 0, deleted: 0 };

export interface LibraryFilter {
  view: LibraryView;
  /** Only photos with this tag, when set. */
  tag: string | null;
  projectId: string | null;
  /** Only the photos filed under this event, when set. */
  eventId?: string | null;
}

/**
 * The studio's photos for one filter, a page at a time, with the counts and tags. Photos the worker
 * is still preparing are asked about every couple of seconds. `refresh` loads the first page and
 * the tags again; the upload queue calls it once per batch, not once per file.
 */
export function useLibrary(filter: LibraryFilter, onSessionEnded: () => void) {
  const { view, tag, projectId } = filter;
  const eventId = filter.eventId ?? null;
  const [counts, setCounts] = useState<LibraryCounts>(NO_COUNTS);
  const [tags, setTags] = useState<{ name: string; count: number }[]>([]);
  const [tagReloads, setTagReloads] = useState(0);
  const [pollError, setPollError] = useState<string | null>(null);
  const known = useRef(new Map<string, KnownAddresses>());
  const addresses = useCallback(
    <T extends LibraryPhoto>(photos: T[]) => keepAddresses(photos, known.current, Date.now()),
    [],
  );

  const list = useCursorList<LibraryPhoto, ImageListResponse>({
    key: `${view}|${tag ?? ''}|${projectId ?? ''}|${eventId ?? ''}`,
    load: async (cursor, signal) => {
      const page = await fetchLibrary(view, cursor, signal, fetch, tag, projectId, eventId);
      return { ...page, items: addresses(page.items) };
    },
    idOf: (photo) => photo.id,
    onPage: (page) => setCounts(page.counts),
    mergeFirstPage: withFreshFirstPage,
    onSessionEnded,
    fallback: 'Could not load photos.',
  });

  // The tag chips, with their counts.
  useEffect(() => {
    fetchTags()
      .then(setTags)
      .catch(() => setTags([]));
  }, [tagReloads]);

  // While the worker is still making previews, ask about just those photos every couple of seconds.
  const { setItems } = list;
  const waiting = useMemo(() => pendingIds(list.items ?? []), [list.items]);
  useEffect(() => {
    if (waiting.length === 0) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      lookupPhotos(waiting, controller.signal)
        .then((answer) => {
          setItems((current) => replacePhotos(current, addresses(answer.items)));
          setCounts(answer.counts);
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          if (error instanceof SessionEndedError) onSessionEnded();
          else setPollError(errorMessage(error, 'Could not load photos.'));
        });
    }, 2000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [waiting, addresses, setItems, onSessionEnded]);

  const { refresh: refreshPhotos } = list;
  const refresh = useCallback(() => {
    refreshPhotos();
    setTagReloads((count) => count + 1);
  }, [refreshPhotos]);

  return {
    photos: list.items,
    error: list.error ?? pollError,
    loadingMore: list.loadingMore,
    sentinel: list.sentinel,
    counts,
    tags,
    setPhotos: setItems,
    loadAll: list.loadAll,
    refresh,
  };
}

export type Library = ReturnType<typeof useLibrary>;
