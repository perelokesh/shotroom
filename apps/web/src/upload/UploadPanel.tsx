import {
  DELETED_KEPT_DAYS,
  UPLOAD_EXTENSIONS,
  UPLOAD_EXTENSIONS_LABEL,
  UPLOAD_MAX_FILE_BYTES,
  uploadKindFromFilename,
  type CreateUploadResponse,
  type LibraryCounts,
  type LibraryPhoto,
  type LibraryView,
} from '@shotroom/shared';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  SessionEndedError,
  changeTag,
  deletePhotos,
  fetchLibrary,
  fetchTags,
  lookupPhotos,
  restorePhotos,
} from '../photos/api';
import { PhotoGrid } from '../photos/PhotoGrid';
import {
  isSelectable,
  keepAddresses,
  mergeTiles,
  pendingIds,
  replacePhotos,
  uploadTotals,
  withFreshFirstPage,
  type KnownAddresses,
  type LocalUpload,
} from '../photos/photos';
import { SelectionBar } from '../photos/SelectionBar';
import { ShareDialog } from '../shares/ShareDialog';
import { formatBytes } from './format';
import { createResumeStore } from './resumeStore';
import { UploadRequestError, cancelUpload, createUpload, sendFile } from './uploadFile';
import { UploadSummary, type SkippedFile } from './UploadSummary';

const ACCEPT = UPLOAD_EXTENSIONS.map((extension) => `.${extension}`).join(',');
const resumable = createResumeStore();
let nextId = 1;

/** Files sent at the same time. Each file also sends a few parts at once. */
const PARALLEL_FILES = 3;
/** How long "Undo" stays after a delete. */
const UNDO_FOR_MS = 8000;

const FILTER_LABELS: Record<LibraryView, string> = {
  all: 'All',
  attention: 'Needs attention',
  processing: 'In progress',
  deleted: 'Recently deleted',
};

const NO_COUNTS: LibraryCounts = { all: 0, processing: 0, attention: 0, deleted: 0 };

interface Notice {
  text: string;
  /** Photos an Undo brings back. */
  undo?: string[];
}

/**
 * The studio's photos, and adding more. Uploads appear as tiles in the same grid as the library,
 * a few files at a time, straight to storage. The library loads a page at a time as the studio
 * scrolls. One line at the bottom sums up the batch.
 */
export function UploadPanel({ onSessionEnded }: { onSessionEnded: () => void }) {
  const [uploads, setUploads] = useState<LocalUpload[]>([]);
  const [skipped, setSkipped] = useState<SkippedFile[]>([]);
  const [library, setLibrary] = useState<LibraryPhoto[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [counts, setCounts] = useState<LibraryCounts>(NO_COUNTS);
  const [loadingMore, setLoadingMore] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [view, setView] = useState<LibraryView>('all');
  /** Only photos with this tag, when set. */
  const [tag, setTag] = useState<string | null>(null);
  const [tags, setTags] = useState<{ name: string; count: number }[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<Notice | null>(null);
  const [sharing, setSharing] = useState(false);
  const controllers = useRef(new Map<number, AbortController>());
  const fileById = useRef(new Map<number, File>());
  const plans = useRef(new Map<number, CreateUploadResponse>());
  const queue = useRef<number[]>([]);
  const running = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);
  const knownAddresses = useRef(new Map<string, KnownAddresses>());

  const update = useCallback((id: number, changes: Partial<LocalUpload>) => {
    setUploads((current) =>
      current.map((upload) => (upload.id === id ? { ...upload, ...changes } : upload)),
    );
  }, []);

  const failed = useCallback(
    (error: unknown) => {
      if (error instanceof SessionEndedError) {
        // The login ended (it expires after 14 days, or the person signed out in another tab).
        onSessionEnded();
        return;
      }
      setLibraryError(error instanceof Error ? error.message : 'Could not load photos.');
    },
    [onSessionEnded],
  );

  const addresses = useCallback(
    <T extends LibraryPhoto>(photos: T[]) =>
      keepAddresses(photos, knownAddresses.current, Date.now()),
    [],
  );

  // Bumping this number loads the first page again; pages further down stay.
  const [reloads, setReloads] = useState(0);
  const refreshLibrary = useCallback(() => setReloads((count) => count + 1), []);
  const viewRef = useRef(`${view}|${tag ?? ''}`);
  // The latest list and cursor, for merging a fresh first page without starting the effect again.
  const libraryRef = useRef(library);
  const cursorRef = useRef(nextCursor);
  useEffect(() => {
    libraryRef.current = library;
    cursorRef.current = nextCursor;
  }, [library, nextCursor]);

  useEffect(() => {
    const controller = new AbortController();
    const key = `${view}|${tag ?? ''}`;
    const switched = viewRef.current !== key;
    viewRef.current = key;
    fetchLibrary(view, null, controller.signal, fetch, tag)
      .then((page) => {
        const fresh = { items: addresses(page.items), nextCursor: page.nextCursor };
        setCounts(page.counts);
        setLibraryError(null);
        const merged = switched
          ? fresh
          : withFreshFirstPage(fresh, {
              items: libraryRef.current ?? [],
              nextCursor: cursorRef.current,
            });
        setLibrary(merged.items);
        setNextCursor(merged.nextCursor);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) failed(error);
      });
    return () => controller.abort();
  }, [view, tag, reloads, addresses, failed]);

  // The tag chips. Loaded again after every change to the library, so the counts stay right.
  useEffect(() => {
    fetchTags()
      .then(setTags)
      .catch(() => setTags([]));
  }, [reloads]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchLibrary(view, nextCursor, undefined, fetch, tag);
      setLibrary((current) => {
        const known = new Set((current ?? []).map((photo) => photo.id));
        return [...(current ?? []), ...addresses(page.items).filter((p) => !known.has(p.id))];
      });
      setNextCursor(page.nextCursor);
      setCounts(page.counts);
    } catch (error) {
      failed(error);
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore, view, tag, addresses, failed]);

  // The next page loads when the end of the grid comes into view.
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !nextCursor) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void loadMore();
      },
      { rootMargin: '800px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [nextCursor, loadMore]);

  // While the worker is still making previews, ask about just those photos every couple of seconds.
  const waiting = useMemo(() => pendingIds(library ?? []), [library]);
  useEffect(() => {
    if (waiting.length === 0) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      lookupPhotos(waiting, controller.signal)
        .then((answer) => {
          setLibrary((current) => replacePhotos(current ?? [], addresses(answer.items)));
          setCounts(answer.counts);
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) failed(error);
        });
    }, 2000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [waiting, addresses, failed]);

  // Undo lasts a few seconds.
  useEffect(() => {
    if (!notice?.undo) return;
    const timer = setTimeout(
      () => setNotice((current) => (current === notice ? { text: current.text } : current)),
      UNDO_FOR_MS,
    );
    return () => clearTimeout(timer);
  }, [notice]);

  const totals = uploadTotals(uploads);

  // Closing the tab stops the uploads that are still running, so ask first.
  useEffect(() => {
    if (totals.active === 0) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [totals.active]);

  /** Sends one file. A retry reuses the plan, so parts that already arrived are not sent again. */
  const run = useCallback(
    async (id: number) => {
      const file = fileById.current.get(id);
      if (!file) return;
      const controller = new AbortController();
      controllers.current.set(id, controller);
      update(id, { status: 'uploading', message: undefined });
      const send = (plan: CreateUploadResponse) => {
        plans.current.set(id, plan);
        update(id, { imageId: plan.imageId });
        return sendFile(file, plan, {
          signal: controller.signal,
          onProgress: (loaded) => update(id, { loaded }),
        });
      };
      const fresh = async () => {
        const plan = await createUpload(file);
        resumable.remember(file, plan);
        return plan;
      };
      try {
        const known = plans.current.get(id);
        // The same file added again after the page was closed continues where it stopped.
        const saved = known ? null : resumable.find(file);
        try {
          await send(known ?? saved ?? (await fresh()));
        } catch (error) {
          // A saved plan whose upload has since finished, been deleted or released by the worker.
          const stale =
            saved &&
            error instanceof UploadRequestError &&
            (error.status === 404 || error.status === 409);
          if (!stale) throw error;
          resumable.forget(file);
          await send(await fresh());
        }
        resumable.forget(file);
        update(id, { status: 'done', loaded: file.size });
        fileById.current.delete(id);
        refreshLibrary();
      } catch (error) {
        if (!controller.signal.aborted) {
          update(id, {
            status: 'failed',
            message: error instanceof Error ? error.message : 'The upload failed.',
          });
        }
      } finally {
        controllers.current.delete(id);
      }
    },
    [refreshLibrary, update],
  );

  /** A few files at a time: when one ends, the next waiting file starts. */
  const startNext = useCallback(() => {
    while (running.current < PARALLEL_FILES) {
      const id = queue.current.shift();
      if (id === undefined) return;
      running.current++;
      void run(id).finally(() => {
        running.current--;
        startNext();
      });
    }
  }, [run]);

  function addFiles(files: FileList | File[]) {
    const accepted: LocalUpload[] = [];
    const refused: SkippedFile[] = [];
    for (const file of Array.from(files)) {
      const kind = uploadKindFromFilename(file.name);
      const reason = !kind
        ? `not supported yet (allowed: ${UPLOAD_EXTENSIONS_LABEL})`
        : file.size === 0
          ? 'the file is empty'
          : file.size > UPLOAD_MAX_FILE_BYTES
            ? `too large (the limit is ${formatBytes(UPLOAD_MAX_FILE_BYTES)})`
            : null;
      if (reason) {
        refused.push({ name: file.name, reason });
        continue;
      }
      const id = nextId++;
      fileById.current.set(id, file);
      queue.current.push(id);
      accepted.push({ id, name: file.name, bytes: file.size, kind, status: 'waiting', loaded: 0 });
    }
    if (refused.length > 0) setSkipped((current) => [...current, ...refused]);
    // The newest batch goes first, in the order the files were picked. Once nothing is running, a new
    // batch starts the count again; the finished files are in the library by then.
    setUploads((current) => {
      const running = current.some(
        (upload) => upload.status === 'waiting' || upload.status === 'uploading',
      );
      return [
        ...accepted,
        ...(running ? current : current.filter((upload) => upload.status !== 'done')),
      ];
    });
    startNext();
  }

  function onPick(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files) addFiles(event.target.files);
    event.target.value = ''; // allows picking the same file again
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer.files);
  }

  function retry(upload: LocalUpload) {
    if (upload.status !== 'failed' || !fileById.current.has(upload.id)) return;
    update(upload.id, { status: 'waiting', message: undefined });
    queue.current.push(upload.id);
    startNext();
  }

  /** Stops an upload, frees its space in storage and takes it out of the library. */
  function remove(upload: LocalUpload) {
    queue.current = queue.current.filter((id) => id !== upload.id);
    controllers.current.get(upload.id)?.abort();
    const file = fileById.current.get(upload.id);
    if (file) resumable.forget(file);
    fileById.current.delete(upload.id);
    const plan = plans.current.get(upload.id);
    plans.current.delete(upload.id);
    setUploads((current) => current.filter((item) => item.id !== upload.id));
    if (plan) {
      void cancelUpload(plan.imageId)
        .then(() => deletePhotos([plan.imageId]))
        .catch(() => {})
        .finally(refreshLibrary);
    }
  }

  const failedUploads = uploads.filter((upload) => upload.status === 'failed');
  const activeUploads = uploads.filter(
    (upload) => upload.status === 'waiting' || upload.status === 'uploading',
  );

  // This page's uploads show in All and In progress; the other filters are the server's.
  const withUploads = !tag && (view === 'all' || view === 'processing');
  const tiles = useMemo(
    () => mergeTiles(withUploads ? uploads : [], library ?? []),
    [withUploads, uploads, library],
  );
  const shown = tiles;
  const selectable = shown.filter(isSelectable).map((tile) => tile.photo.id);
  const tagCount = tags.find((known) => known.name === tag)?.count ?? 0;
  const selectableCount = Math.max(selectable.length, tag ? tagCount : counts[view]);

  function choose(next: LibraryView, nextTag: string | null = null) {
    if (next === view && nextTag === tag) return;
    stopSelecting();
    setLibrary(null);
    setNextCursor(null);
    setView(next);
    setTag(nextTag);
  }

  async function tagSelected(action: 'tag' | 'untag', name: string) {
    try {
      const changed = await changeTag(action, [...selected], name);
      const photos = changed === 1 ? '1 photo' : `${changed} photos`;
      setNotice({
        text: action === 'tag' ? `Tagged ${photos} “${name}”` : `Took “${name}” off ${photos}`,
      });
      stopSelecting();
    } catch (error) {
      if (error instanceof SessionEndedError) {
        onSessionEnded();
        return;
      }
      setNotice({ text: error instanceof Error ? error.message : 'The tag could not be saved.' });
    } finally {
      refreshLibrary();
    }
  }

  /** Select all means all of this filter, so the pages not loaded yet are loaded first. */
  async function selectAll() {
    let items = library ?? [];
    let cursor = nextCursor;
    try {
      while (cursor) {
        const page = await fetchLibrary(view, cursor, undefined, fetch, tag);
        items = [...items, ...addresses(page.items)];
        cursor = page.nextCursor;
      }
    } catch (error) {
      failed(error);
      return;
    }
    setLibrary(items);
    setNextCursor(null);
    setSelected(new Set(items.map((photo) => photo.id)));
  }

  function toggle(imageId: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(imageId)) next.add(imageId);
      return next;
    });
  }

  function stopSelecting() {
    setSelecting(false);
    setSelected(new Set());
  }

  async function deleteSelected() {
    const ids = [...selected];
    try {
      const deleted = await deletePhotos(ids);
      // Finished uploads of this page would otherwise reappear as tiles once their photos are gone.
      setUploads((current) =>
        current.filter((upload) => !(upload.imageId && selected.has(upload.imageId))),
      );
      setLibrary((current) => (current ?? []).filter((photo) => !selected.has(photo.id)));
      setNotice({
        text: deleted === 1 ? '1 photo deleted' : `${deleted} photos deleted`,
        undo: ids,
      });
      stopSelecting();
    } catch (error) {
      if (error instanceof SessionEndedError) {
        onSessionEnded();
        return;
      }
      setNotice({
        text: error instanceof Error ? error.message : 'The photos could not be deleted.',
      });
    } finally {
      refreshLibrary();
    }
  }

  async function restore(ids: string[], afterUndo: boolean) {
    try {
      const restored = await restorePhotos(ids);
      if (!afterUndo) {
        setLibrary((current) => (current ?? []).filter((photo) => !ids.includes(photo.id)));
      }
      setNotice({ text: restored === 1 ? '1 photo restored' : `${restored} photos restored` });
      stopSelecting();
    } catch (error) {
      if (error instanceof SessionEndedError) {
        onSessionEnded();
        return;
      }
      setNotice({
        text: error instanceof Error ? error.message : 'The photos could not be restored.',
      });
    } finally {
      refreshLibrary();
    }
  }

  const empty = library !== null && tiles.length === 0 && view === 'all' && counts.all === 0;
  const addButton = (
    <label className="add-photos">
      <input type="file" multiple accept={ACCEPT} onChange={onPick} />
      Add photos
    </label>
  );

  return (
    <section
      aria-labelledby="library-heading"
      className={dragging ? 'library dragging' : 'library'}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={onDrop}
    >
      <div className="library-head">
        <h2 id="library-heading">Your photos</h2>
        {!empty && (
          <div className="library-actions">
            {!selecting && (
              <button
                className="quiet"
                disabled={selectable.length === 0}
                onClick={() => {
                  setNotice(null);
                  setSelecting(true);
                }}
              >
                Select
              </button>
            )}
            {addButton}
          </div>
        )}
      </div>

      {libraryError && (
        <p role="alert" className="bad">
          {libraryError}
        </p>
      )}
      {library === null && !libraryError && <p className="muted">Loading your photos…</p>}

      {/* With no photos, the large area invites the first upload. Once there are photos, the whole
          section still takes drops: its outline shows only while a file is dragged over it. */}
      {empty && (
        <label className={dragging ? 'dropzone dragging' : 'dropzone'}>
          <input type="file" multiple accept={ACCEPT} onChange={onPick} />
          <span className="dropzone-title">No photos yet. Choose photos or drop them here</span>
          <span className="dropzone-hint">
            JPEG, HEIC and RAW files, up to {formatBytes(UPLOAD_MAX_FILE_BYTES)} each
          </span>
        </label>
      )}
      {dragging && !empty && (
        <p className="drop-overlay" aria-hidden="true">
          Drop to upload
        </p>
      )}

      {!empty && (
        <div className="chips" role="group" aria-label="Show">
          {(['all', 'attention', 'processing', 'deleted'] as const).map((key) =>
            key === 'all' || key === view || counts[key] > 0 ? (
              <button
                key={key}
                className={key === 'attention' ? 'chip chip-attention' : 'chip'}
                aria-pressed={view === key && !tag}
                onClick={() => choose(key)}
              >
                {FILTER_LABELS[key]} <span className="chip-count">{counts[key]}</span>
              </button>
            ) : null,
          )}
          {tags.length > 0 && <span className="chips-divider" aria-hidden="true" />}
          {tags.map((known) => (
            <button
              key={known.name}
              className="chip chip-tag"
              aria-pressed={tag === known.name}
              onClick={() => choose('all', tag === known.name ? null : known.name)}
            >
              {known.name} <span className="chip-count">{known.count}</span>
            </button>
          ))}
        </div>
      )}
      {view === 'deleted' && (
        <p className="muted">
          Deleted photos stay here for {DELETED_KEPT_DAYS} days, then their files are removed for
          good.
        </p>
      )}

      {selecting && (
        <SelectionBar
          count={selected.size}
          selectableCount={selectableCount}
          restoring={view === 'deleted'}
          onSelectAll={() => void selectAll()}
          onClear={() => setSelected(new Set())}
          onDelete={deleteSelected}
          onRestore={() => restore([...selected], false)}
          onShare={() => setSharing(true)}
          onDone={stopSelecting}
          tags={tags.map((known) => known.name)}
          activeTag={tag}
          onTag={tagSelected}
        />
      )}
      {sharing && (
        <ShareDialog
          // Only photos that are ready can be shared; the server leaves out the rest.
          imageIds={[...selected]}
          onClose={(created) => {
            setSharing(false);
            if (created) {
              setNotice({ text: 'Link made. All your links are under Links' });
              stopSelecting();
            }
          }}
        />
      )}
      <p className="notice" role="status">
        {notice?.text}
        {notice?.undo && (
          <button className="quiet" onClick={() => void restore(notice.undo!, true)}>
            Undo
          </button>
        )}
      </p>

      {library !== null && shown.length === 0 && !empty && (
        <p className="muted">{view === 'deleted' ? 'Nothing deleted lately' : 'No photos here'}</p>
      )}
      {shown.length > 0 && (
        <PhotoGrid
          tiles={shown}
          selecting={selecting}
          selected={selected}
          onToggle={toggle}
          onRetry={retry}
          onRemove={remove}
        />
      )}
      <div ref={sentinel} />
      {loadingMore && <p className="muted">Loading more photos…</p>}

      <UploadSummary
        totals={totals}
        skipped={skipped}
        onRetryFailed={() => failedUploads.forEach(retry)}
        onRemoveFailed={() => failedUploads.forEach(remove)}
        onCancelAll={() => [...activeUploads, ...failedUploads].forEach(remove)}
        onDismiss={() => {
          setUploads((current) => current.filter((upload) => upload.status !== 'done'));
          setSkipped([]);
        }}
      />
    </section>
  );
}
