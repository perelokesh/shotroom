import {
  UPLOAD_EXTENSIONS,
  UPLOAD_EXTENSIONS_LABEL,
  UPLOAD_MAX_FILE_BYTES,
  imageListResponseSchema,
  uploadKindFromFilename,
  type CreateUploadResponse,
  type ImageSummary,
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
import { deletePhotos, SessionEndedError } from '../photos/api';
import { PhotoGrid } from '../photos/PhotoGrid';
import {
  countGroups,
  isSelectable,
  keepAddresses,
  mergeTiles,
  needsPolling,
  tileGroup,
  uploadTotals,
  type KnownAddresses,
  type LocalUpload,
  type TileGroup,
} from '../photos/photos';
import { SelectionBar } from '../photos/SelectionBar';
import { formatBytes } from './format';
import { cancelUpload, createUpload, sendFile } from './uploadFile';
import { UploadSummary, type SkippedFile } from './UploadSummary';

const ACCEPT = UPLOAD_EXTENSIONS.map((extension) => `.${extension}`).join(',');
let nextId = 1;

type Filter = 'all' | Exclude<TileGroup, 'ready'>;
const FILTER_LABELS: Record<Filter, string> = {
  all: 'All',
  attention: 'Needs attention',
  processing: 'In progress',
};

/**
 * The studio's photos, and adding more. Uploads appear as tiles in the same grid as the library,
 * one file at a time, straight to storage. One line at the bottom sums up the batch.
 */
export function UploadPanel({ onSessionEnded }: { onSessionEnded: () => void }) {
  const [uploads, setUploads] = useState<LocalUpload[]>([]);
  const [skipped, setSkipped] = useState<SkippedFile[]>([]);
  const [library, setLibrary] = useState<ImageSummary[] | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const controllers = useRef(new Map<number, AbortController>());
  const fileById = useRef(new Map<number, File>());
  const plans = useRef(new Map<number, CreateUploadResponse>());
  const queue = useRef<number[]>([]);
  const busy = useRef(false);
  const knownAddresses = useRef(new Map<string, KnownAddresses>());

  const update = useCallback((id: number, changes: Partial<LocalUpload>) => {
    setUploads((current) =>
      current.map((upload) => (upload.id === id ? { ...upload, ...changes } : upload)),
    );
  }, []);

  // Bumping this number loads the list again.
  const [reloads, setReloads] = useState(0);
  const refreshLibrary = useCallback(() => setReloads((count) => count + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/images', { signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) {
          // The login ended (it expires after 14 days, or the person signed out in another tab).
          onSessionEnded();
          return;
        }
        const body: unknown = await response.json();
        if (!response.ok) {
          throw new Error(
            body && typeof body === 'object' && 'error' in body
              ? String(body.error)
              : 'Could not load photos.',
          );
        }
        setLibrary(
          keepAddresses(
            imageListResponseSchema.parse(body).items,
            knownAddresses.current,
            Date.now(),
          ),
        );
        setLibraryError(null);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLibraryError(error instanceof Error ? error.message : 'Could not load photos.');
      });
    return () => controller.abort();
  }, [reloads, onSessionEnded]);

  // While the worker is still making previews, look again every couple of seconds.
  useEffect(() => {
    if (!library || !needsPolling(library)) return;
    const timer = setTimeout(refreshLibrary, 2000);
    return () => clearTimeout(timer);
  }, [library, refreshLibrary]);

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
      try {
        let plan = plans.current.get(id);
        if (!plan) {
          plan = await createUpload(file);
          plans.current.set(id, plan);
          update(id, { imageId: plan.imageId });
        }
        await sendFile(file, plan, {
          signal: controller.signal,
          onProgress: (loaded) => update(id, { loaded }),
        });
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

  /** One file at a time: when the current file ends, the next waiting file starts. */
  const startNext = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      for (let id = queue.current.shift(); id !== undefined; id = queue.current.shift()) {
        await run(id);
      }
    } finally {
      busy.current = false;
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
    void startNext();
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
    void startNext();
  }

  /** Stops an upload, frees its space in storage and takes it out of the library. */
  function remove(upload: LocalUpload) {
    queue.current = queue.current.filter((id) => id !== upload.id);
    controllers.current.get(upload.id)?.abort();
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

  const tiles = useMemo(() => mergeTiles(uploads, library ?? []), [uploads, library]);
  const counts = countGroups(tiles);
  // A filter that no longer has photos falls back to all of them.
  const activeFilter = filter !== 'all' && counts[filter] === 0 ? 'all' : filter;
  const shown =
    activeFilter === 'all' ? tiles : tiles.filter((tile) => tileGroup(tile) === activeFilter);
  const selectable = shown.filter(isSelectable).map((tile) => tile.photo.id);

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
      setNotice(deleted === 1 ? '1 photo deleted.' : `${deleted} photos deleted.`);
      stopSelecting();
    } catch (error) {
      if (error instanceof SessionEndedError) {
        onSessionEnded();
        return;
      }
      setNotice(error instanceof Error ? error.message : 'The photos could not be deleted.');
    } finally {
      refreshLibrary();
    }
  }

  const empty = library !== null && tiles.length === 0;
  const addButton = (
    <label className="add-photos touch-only">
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
      {!empty && (
        <p className="drop-hint touch-only">
          JPEG and RAW, up to {formatBytes(UPLOAD_MAX_FILE_BYTES)} each.
        </p>
      )}

      {libraryError && (
        <p role="alert" className="bad">
          {libraryError}
        </p>
      )}
      {library === null && !libraryError && <p className="muted">Loading your photos…</p>}

      {/* With no photos, every screen gets the large area. Otherwise only desktops keep it (see styles.css);
          phones and tablets use the Add photos button. */}
      {library !== null && (
        <label
          className={['dropzone', dragging && 'dragging', !empty && 'desktop-only']
            .filter(Boolean)
            .join(' ')}
        >
          <input type="file" multiple accept={ACCEPT} onChange={onPick} />
          <span className="dropzone-title">
            {empty
              ? 'No photos yet. Choose photos or drop them here.'
              : 'Choose photos or drop them here'}
          </span>
          <span className="dropzone-hint">
            JPEG and RAW files, up to {formatBytes(UPLOAD_MAX_FILE_BYTES)} each
          </span>
        </label>
      )}

      {tiles.length > 0 && (counts.attention > 0 || counts.processing > 0) && (
        <div className="chips" role="group" aria-label="Show">
          {(['all', 'attention', 'processing'] as const).map((key) =>
            key === 'all' || counts[key] > 0 ? (
              <button
                key={key}
                className={key === 'attention' ? 'chip chip-attention' : 'chip'}
                aria-pressed={activeFilter === key}
                onClick={() => setFilter(key)}
              >
                {FILTER_LABELS[key]} {counts[key]}
              </button>
            ) : null,
          )}
        </div>
      )}

      {selecting && (
        <SelectionBar
          count={selected.size}
          selectableCount={selectable.length}
          onSelectAll={() => setSelected(new Set(selectable))}
          onClear={() => setSelected(new Set())}
          onDelete={deleteSelected}
          onDone={stopSelecting}
        />
      )}
      <p className="notice" role="status">
        {notice}
      </p>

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
