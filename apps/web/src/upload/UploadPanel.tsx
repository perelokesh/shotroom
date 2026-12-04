import {
  UPLOAD_EXTENSIONS,
  UPLOAD_EXTENSIONS_LABEL,
  UPLOAD_MAX_FILE_BYTES,
  imageListResponseSchema,
  uploadKindFromFilename,
  type CreateUploadResponse,
  type ImageSummary,
} from '@shotroom/shared';
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { formatBytes } from './format';
import { cancelUpload, createUpload, sendFile } from './uploadFile';

type ItemStatus = 'waiting' | 'uploading' | 'done' | 'failed' | 'rejected' | 'cancelled';

interface Item {
  id: number;
  file: File;
  status: ItemStatus;
  loaded: number;
  message?: string;
}

const ACCEPT = UPLOAD_EXTENSIONS.map((extension) => `.${extension}`).join(',');
let nextId = 1;

/** Lets the person pick photos and sends them, one file at a time, straight to storage. */
export function UploadPanel({ onSessionEnded }: { onSessionEnded: () => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [library, setLibrary] = useState<ImageSummary[] | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const controllers = useRef(new Map<number, AbortController>());
  const fileById = useRef(new Map<number, File>());
  const plans = useRef(new Map<number, CreateUploadResponse>());
  const queue = useRef<number[]>([]);
  const busy = useRef(false);

  const update = useCallback((id: number, changes: Partial<Item>) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...changes } : item)));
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
        setLibrary(imageListResponseSchema.parse(body).items);
        setLibraryError(null);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLibraryError(error instanceof Error ? error.message : 'Could not load photos.');
      });
    return () => controller.abort();
  }, [reloads, onSessionEnded]);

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
        }
        await sendFile(file, plan, {
          signal: controller.signal,
          onProgress: (loaded) => update(id, { loaded }),
        });
        update(id, { status: 'done', loaded: file.size });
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
    const added: Item[] = Array.from(files).map((file) => {
      const problem = !uploadKindFromFilename(file.name)
        ? `Not supported yet. Allowed: ${UPLOAD_EXTENSIONS_LABEL}.`
        : file.size === 0
          ? 'This file is empty.'
          : file.size > UPLOAD_MAX_FILE_BYTES
            ? `Too large. The limit is ${formatBytes(UPLOAD_MAX_FILE_BYTES)}.`
            : undefined;
      const id = nextId++;
      if (!problem) {
        fileById.current.set(id, file);
        queue.current.push(id);
      }
      return { id, file, status: problem ? 'rejected' : 'waiting', loaded: 0, message: problem };
    });
    setItems((current) => [...added, ...current]);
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

  function retry(item: Item) {
    update(item.id, { status: 'waiting', message: undefined });
    queue.current.push(item.id);
    void startNext();
  }

  function cancel(item: Item) {
    queue.current = queue.current.filter((id) => id !== item.id);
    controllers.current.get(item.id)?.abort();
    const plan = plans.current.get(item.id);
    if (plan) void cancelUpload(plan.imageId);
    update(item.id, { status: 'cancelled', message: 'Cancelled.' });
  }

  return (
    <>
      <section aria-labelledby="upload-heading">
        <h2 id="upload-heading">Upload photos</h2>
        <label
          className={dragging ? 'dropzone dragging' : 'dropzone'}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <input type="file" multiple accept={ACCEPT} onChange={onPick} />
          <span className="dropzone-title">Choose photos or drop them here</span>
          <span className="dropzone-hint">
            JPEG and RAW files, up to {formatBytes(UPLOAD_MAX_FILE_BYTES)} each
          </span>
        </label>

        {items.length > 0 && (
          <ul className="uploads" aria-live="polite">
            {items.map((item) => (
              <li key={item.id} className={`upload ${item.status}`}>
                <div className="upload-head">
                  <span className="upload-name">{item.file.name}</span>
                  <span className="upload-size">{formatBytes(item.file.size)}</span>
                </div>
                {(item.status === 'uploading' || item.status === 'waiting') && (
                  <progress
                    max={item.file.size}
                    value={item.loaded}
                    aria-label={`Uploading ${item.file.name}`}
                  />
                )}
                <div className="upload-foot">
                  <span>{statusText(item)}</span>
                  {item.status === 'failed' && <button onClick={() => retry(item)}>Retry</button>}
                  {(item.status === 'uploading' ||
                    item.status === 'waiting' ||
                    item.status === 'failed') && (
                    <button className="quiet" onClick={() => cancel(item)}>
                      Cancel
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="library-heading">
        <h2 id="library-heading">Your photos</h2>
        {libraryError && (
          <p role="alert" className="bad">
            {libraryError}
          </p>
        )}
        {library && library.length === 0 && <p className="muted">Nothing uploaded yet.</p>}
        {library && library.length > 0 && (
          <table className="library">
            <thead>
              <tr>
                <th scope="col">File</th>
                <th scope="col">Type</th>
                <th scope="col">Size</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {library.map((image) => (
                <tr key={image.id}>
                  <td>{image.originalFilename}</td>
                  <td>{image.kind}</td>
                  <td>{formatBytes(image.bytes)}</td>
                  <td
                    className={
                      image.status === 'UPLOADED' ? 'good' : image.status === 'FAILED' ? 'bad' : ''
                    }
                  >
                    {image.status === 'UPLOADED'
                      ? 'Uploaded'
                      : image.status === 'FAILED'
                        ? 'Failed'
                        : 'Uploading'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

function statusText(item: Item): string {
  switch (item.status) {
    case 'waiting':
      return 'Waiting…';
    case 'uploading': {
      const percent = Math.floor((item.loaded / item.file.size) * 100);
      return `Uploading… ${percent}%`;
    }
    case 'done':
      return 'Uploaded';
    case 'failed':
      return `Failed: ${item.message ?? 'The upload failed.'}`;
    case 'rejected':
    case 'cancelled':
      return item.message ?? '';
  }
}
