import { createUploadResponseSchema, type CreateUploadResponse } from '@shotroom/shared';

/**
 * Remembers the upload plan of every file that is being sent, in this browser, so that an upload
 * interrupted by closing the page can continue: when the studio adds the same file again, the parts
 * already in storage are not sent twice.
 *
 * A file is recognised by its name, size and last-modified time. A plan belongs to the project the
 * file was being uploaded to: adding the file again to another project starts a new upload. Plans
 * are kept for less than a day, because the worker gives up on unfinished uploads after 24 hours.
 */
const KEY = 'shotroom.upload-plans.v2';
const KEEP_FOR_MS = 20 * 60 * 60 * 1000;

interface Saved {
  plan: CreateUploadResponse;
  projectId: string;
  savedAt: number;
}

export interface ResumeStore {
  /** The plan of an unfinished upload of this file into this project, if there is one. */
  find(file: File, projectId: string): CreateUploadResponse | null;
  remember(file: File, projectId: string, plan: CreateUploadResponse): void;
  forget(file: File): void;
}

export function fileFingerprint(file: Pick<File, 'name' | 'size' | 'lastModified'>): string {
  return `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
}

/**
 * `storage` is localStorage by default. Every read and write is allowed to fail (private windows,
 * full storage): the upload then simply starts from the beginning.
 */
export function createResumeStore(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeLocalStorage(),
  now: () => number = Date.now,
): ResumeStore {
  function load(): Record<string, Saved> {
    try {
      const raw = storage?.getItem(KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      if (!parsed || typeof parsed !== 'object') return {};
      const fresh: Record<string, Saved> = {};
      for (const [fingerprint, value] of Object.entries(parsed as Record<string, unknown>)) {
        const saved = value as Partial<Saved>;
        const plan = createUploadResponseSchema.safeParse(saved?.plan);
        if (
          plan.success &&
          typeof saved.projectId === 'string' &&
          typeof saved.savedAt === 'number' &&
          now() - saved.savedAt < KEEP_FOR_MS
        ) {
          fresh[fingerprint] = {
            plan: plan.data,
            projectId: saved.projectId,
            savedAt: saved.savedAt,
          };
        }
      }
      return fresh;
    } catch {
      return {};
    }
  }

  function save(all: Record<string, Saved>) {
    try {
      storage?.setItem(KEY, JSON.stringify(all));
    } catch {
      // Nothing to do: resuming is a convenience, the upload works without it.
    }
  }

  return {
    find(file, projectId) {
      const saved = load()[fileFingerprint(file)];
      return saved?.projectId === projectId ? saved.plan : null;
    },
    remember(file, projectId, plan) {
      save({ ...load(), [fileFingerprint(file)]: { plan, projectId, savedAt: now() } });
    },
    forget(file) {
      const all = load();
      delete all[fileFingerprint(file)];
      save(all);
    },
  };
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}
