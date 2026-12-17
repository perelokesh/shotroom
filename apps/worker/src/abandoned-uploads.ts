/**
 * Uploads nobody finished: the tab was closed, the laptop slept, the connection dropped for good.
 * Their parts sit in storage and the photo shows "Uploading…" for ever. After a day, the worker
 * marks them as failed (so the studio can delete them) and throws the parts away.
 */

/** An upload this old is treated as abandoned. Even a 1 GiB file on a slow line finishes sooner. */
export const ABANDONED_AFTER_SECONDS = 24 * 60 * 60;

/** What the studio reads on the tile. */
export const ABANDONED_PROBLEM =
  'This upload was not finished, so the file was not stored. Upload it again.';

export interface AbandonedUpload {
  companyId: string;
  imageId: string;
  storageKey: string;
  uploadId: string;
}

export interface AbandonedUploadsRepo {
  /** Uploads still in progress that were started at least this long ago, in every studio, oldest first. */
  listAbandoned(input: { olderThanSeconds: number; limit: number }): Promise<AbandonedUpload[]>;
  /**
   * Marks one upload as failed and forgets its storage upload id, but only if it is still
   * uploading. Returns false when it finished (or was cancelled) in the meantime.
   */
  markAbandoned(upload: { companyId: string; imageId: string }, problem: string): Promise<boolean>;
}

export interface AbandonedUploadsDeps {
  repo: AbandonedUploadsRepo;
  /** Throws the unfinished upload's parts away in storage. */
  abort(storageKey: string, uploadId: string): Promise<void>;
  log: { error(message: string, error?: unknown, fields?: Record<string, unknown>): void };
}

/**
 * Releases abandoned uploads. Returns how many were released.
 *
 * The photo is marked first: from then on the API refuses to complete it, so a tab that wakes up
 * cannot finish an upload whose parts are being thrown away. If storage cannot abort it, the bucket's
 * clean-up rule (pnpm storage:setup) removes the parts a few days later.
 */
export async function releaseAbandonedUploads(
  deps: AbandonedUploadsDeps,
  options: { olderThanSeconds?: number; limit?: number } = {},
): Promise<number> {
  const uploads = await deps.repo.listAbandoned({
    olderThanSeconds: options.olderThanSeconds ?? ABANDONED_AFTER_SECONDS,
    limit: options.limit ?? 100,
  });
  let released = 0;
  for (const upload of uploads) {
    if (!(await deps.repo.markAbandoned(upload, ABANDONED_PROBLEM))) continue;
    released++;
    await deps.abort(upload.storageKey, upload.uploadId).catch((error: unknown) => {
      deps.log.error('could not abort an abandoned upload', error, {
        companyId: upload.companyId,
        imageId: upload.imageId,
      });
    });
  }
  return released;
}
