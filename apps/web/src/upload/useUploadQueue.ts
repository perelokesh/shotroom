import {
  UPLOAD_MAX_FILE_BYTES,
  uploadKindFromFilename,
  uploadRefusal,
  type CreateUploadResponse,
} from '@shotroom/shared';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { RequestError, SessionEndedError } from '../api/http';
import { uploadTotals, type LocalUpload, type UploadTotals } from '../photos/photos';
import { formatBytes } from './format';
import type { ResumeStore } from './resumeStore';
import type { UploadHooks } from './uploadFile';
import type { SkippedFile } from './UploadSummary';

/** Files sent at the same time. Each file also sends a few parts at once. */
export const PARALLEL_FILES = 3;

export interface ProjectRef {
  id: string;
  name: string;
  /** An event of the project the files are filed under, on the event's own page. */
  event?: { id: string; name: string } | null;
}

/** Everything the queue does outside itself. Real calls in the app, fakes in tests. */
export interface UploadQueueDeps {
  createUpload(file: File, projectId: string, eventId?: string): Promise<CreateUploadResponse>;
  sendFile(
    file: File,
    plan: CreateUploadResponse,
    hooks: Pick<UploadHooks, 'signal' | 'onProgress' | 'batchId'>,
  ): Promise<void>;
  cancelUpload(imageId: string): Promise<void>;
  deletePhotos(imageIds: string[]): Promise<unknown>;
  resume: ResumeStore;
  /** The project an upload went into, so the next dialog suggests it. */
  rememberProject?(projectId: string): void;
  /**
   * Every file of the batch has finished (or failed) and at least one arrived: the library loads
   * once now, instead of once per file.
   */
  onBatchEnd(): void;
  /** An upload was cancelled and its photo deleted: the library should load again. */
  onRemoved(): void;
  onSessionEnded(): void;
  /** Files at the same time. PARALLEL_FILES unless set. */
  parallel?: number;
}

/** The calls that send files, which a screen may replace in tests. */
export type UploadCalls = Pick<
  UploadQueueDeps,
  'createUpload' | 'sendFile' | 'cancelUpload' | 'deletePhotos' | 'resume'
>;

export interface UploadQueueState {
  /** This page's uploads, the newest batch first. */
  uploads: LocalUpload[];
  /** Files picked or dropped, waiting for the upload dialog's project. Null when none. */
  pending: File[] | null;
  /** Files refused before anything was sent, with the reason. */
  skipped: SkippedFile[];
}

export interface UploadQueue {
  getState(): UploadQueueState;
  subscribe(listener: () => void): () => void;
  /** Checks files (type, size) and keeps the good ones for the upload dialog. Nothing is sent yet. */
  offer(files: Iterable<File>): void;
  cancelPending(): void;
  /** The upload dialog's answer: the pending files go into this project, a few at a time. */
  start(project: ProjectRef): void;
  retry(id: number): void;
  /** Stops an upload, frees its space in storage and takes its photo out of the library. */
  remove(id: number): void;
  retryFailed(): void;
  removeFailed(): void;
  cancelAll(): void;
  /** Forgets finished uploads and refused files (the summary's close button). */
  dismiss(): void;
  /** Forgets finished uploads of these photos (they were deleted). */
  forgetPhotos(imageIds: ReadonlySet<string>): void;
  /** Uses these from now on (a screen's callbacks change between renders). */
  configure(deps: UploadQueueDeps): void;
}

/** Why a file is refused before sending, or null when it can go. */
export function refusalOf(file: Pick<File, 'name' | 'size'>): string | null {
  const refusal = uploadRefusal(file.name);
  if (refusal) return refusal;
  if (file.size === 0) return 'The file is empty.';
  if (file.size > UPLOAD_MAX_FILE_BYTES) {
    return `Too large: the limit is ${formatBytes(UPLOAD_MAX_FILE_BYTES)}.`;
  }
  return null;
}

/**
 * The upload queue, without React. A few files are sent at a time; when one ends the next waiting
 * file starts. A retry reuses the file's plan, so parts that already arrived are not sent again, and
 * a file added again after the page was closed continues from the saved plan.
 */
export function createUploadQueue(initial: UploadQueueDeps): UploadQueue {
  let deps = initial;
  const parallel = initial.parallel ?? PARALLEL_FILES;
  let state: UploadQueueState = { uploads: [], pending: null, skipped: [] };
  const listeners = new Set<() => void>();
  const files = new Map<number, File>();
  const projects = new Map<number, ProjectRef>();
  const plans = new Map<number, CreateUploadResponse>();
  /** The batch each file was added in. A retry later still counts in its own batch. */
  const batches = new Map<number, string>();
  /** The batch files join while others are still on their way. A new one once the queue is idle. */
  let currentBatch = crypto.randomUUID();
  const controllers = new Map<number, AbortController>();
  let waiting: number[] = [];
  let running = 0;
  let nextId = 1;
  /** Files that arrived since the library last loaded. */
  let arrivedSinceReconcile = 0;

  function set(change: Partial<UploadQueueState>) {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  }
  const update = (id: number, changes: Partial<LocalUpload>) =>
    set({
      uploads: state.uploads.map((upload) =>
        upload.id === id ? { ...upload, ...changes } : upload,
      ),
    });

  async function run(id: number) {
    const file = files.get(id);
    const target = projects.get(id);
    if (!file || !target) return;
    const controller = new AbortController();
    controllers.set(id, controller);
    update(id, { status: 'uploading', message: undefined });
    const send = (plan: CreateUploadResponse) => {
      plans.set(id, plan);
      update(id, { imageId: plan.imageId });
      const batchId = batches.get(id);
      return deps.sendFile(file, plan, {
        signal: controller.signal,
        onProgress: (loaded) => update(id, { loaded }),
        ...(batchId ? { batchId } : {}),
      });
    };
    // The upload's own project, chosen when it was added: a retry or a resume never changes it.
    // A file saved for one event is not resumed into another: the plan's photo is filed already.
    const place = target.event ? `${target.id}/${target.event.id}` : target.id;
    const fresh = async () => {
      const plan = target.event
        ? await deps.createUpload(file, target.id, target.event.id)
        : await deps.createUpload(file, target.id);
      deps.resume.remember(file, place, plan);
      return plan;
    };
    try {
      const known = plans.get(id);
      const saved = known ? null : deps.resume.find(file, place);
      try {
        await send(known ?? saved ?? (await fresh()));
      } catch (error) {
        // A saved plan whose upload has since finished, been deleted or released by the worker.
        const stale =
          saved && error instanceof RequestError && (error.status === 404 || error.status === 409);
        if (!stale) throw error;
        deps.resume.forget(file);
        await send(await fresh());
      }
      deps.resume.forget(file);
      files.delete(id);
      // The finished file stays in this page's list as its tile until the library has it.
      update(id, { status: 'done', loaded: file.size });
      arrivedSinceReconcile++;
    } catch (error) {
      if (error instanceof SessionEndedError) deps.onSessionEnded();
      if (!controller.signal.aborted) {
        update(id, {
          status: 'failed',
          message: error instanceof Error ? error.message : 'The upload failed.',
        });
      }
    } finally {
      controllers.delete(id);
    }
  }

  function startNext() {
    while (running < parallel) {
      const id = waiting.shift();
      if (id === undefined) break;
      running++;
      void run(id).finally(() => {
        running--;
        startNext();
      });
    }
    // The batch is over when nothing runs and nothing waits: the library loads once.
    if (running === 0 && waiting.length === 0 && arrivedSinceReconcile > 0) {
      arrivedSinceReconcile = 0;
      deps.onBatchEnd();
    }
  }

  function remove(id: number) {
    waiting = waiting.filter((other) => other !== id);
    controllers.get(id)?.abort();
    const file = files.get(id);
    if (file) deps.resume.forget(file);
    files.delete(id);
    projects.delete(id);
    batches.delete(id);
    const plan = plans.get(id);
    plans.delete(id);
    set({ uploads: state.uploads.filter((upload) => upload.id !== id) });
    if (plan) {
      void deps
        .cancelUpload(plan.imageId)
        .then(() => deps.deletePhotos([plan.imageId]))
        .catch(() => {})
        .finally(() => deps.onRemoved());
    }
  }

  function retry(id: number) {
    const upload = state.uploads.find((candidate) => candidate.id === id);
    if (upload?.status !== 'failed' || !files.has(id)) return;
    update(id, { status: 'waiting', message: undefined });
    waiting.push(id);
    startNext();
  }

  const withStatus = (...statuses: LocalUpload['status'][]) =>
    state.uploads.filter((upload) => statuses.includes(upload.status)).map((upload) => upload.id);

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    offer(offered) {
      const accepted: File[] = [];
      const refused: SkippedFile[] = [];
      for (const file of offered) {
        const reason = refusalOf(file);
        if (reason) refused.push({ name: file.name, reason });
        else accepted.push(file);
      }
      set({
        skipped: refused.length > 0 ? [...state.skipped, ...refused] : state.skipped,
        pending: accepted.length > 0 ? [...(state.pending ?? []), ...accepted] : state.pending,
      });
    },

    cancelPending: () => set({ pending: null }),

    start(project) {
      const batch = state.pending ?? [];
      if (batch.length === 0) return;
      deps.rememberProject?.(project.id);
      // The newest batch goes first, in the order the files were picked. Once nothing is running, a
      // new batch starts the count again; the finished files are in the library by then.
      const busy = state.uploads.some(
        (upload) => upload.status === 'waiting' || upload.status === 'uploading',
      );
      if (!busy) currentBatch = crypto.randomUUID();
      const added: LocalUpload[] = batch.map((file) => {
        const id = nextId++;
        files.set(id, file);
        batches.set(id, currentBatch);
        projects.set(id, { id: project.id, name: project.name, event: project.event ?? null });
        waiting.push(id);
        return {
          id,
          name: file.name,
          bytes: file.size,
          kind: uploadKindFromFilename(file.name),
          status: 'waiting',
          loaded: 0,
          project: { id: project.id, name: project.name },
          ...(project.event ? { event: project.event } : {}),
        };
      });
      set({
        pending: null,
        uploads: [
          ...added,
          ...(busy ? state.uploads : state.uploads.filter((upload) => upload.status !== 'done')),
        ],
      });
      startNext();
    },

    retry,
    remove,
    retryFailed: () => withStatus('failed').forEach(retry),
    removeFailed: () => withStatus('failed').forEach(remove),
    cancelAll: () => withStatus('waiting', 'uploading', 'failed').forEach(remove),
    dismiss: () =>
      set({ uploads: state.uploads.filter((upload) => upload.status !== 'done'), skipped: [] }),
    configure: (next) => {
      deps = next;
    },
    forgetPhotos: (imageIds) =>
      set({
        uploads: state.uploads.filter(
          (upload) => !(upload.imageId && imageIds.has(upload.imageId)),
        ),
      }),
  };
}

/**
 * The queue for a screen. It is made once; `deps` may change between renders (new callbacks), and
 * it always calls the latest ones. Closing the tab while files are sending asks first.
 */
export function useUploadQueue(
  deps: UploadQueueDeps,
): UploadQueueState & { queue: UploadQueue; totals: UploadTotals } {
  const [queue] = useState(() => createUploadQueue(deps));
  useEffect(() => queue.configure(deps));
  const state = useSyncExternalStore(queue.subscribe, queue.getState);
  const totals = uploadTotals(state.uploads);

  useEffect(() => {
    if (totals.active === 0) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [totals.active]);

  return { ...state, queue, totals };
}
