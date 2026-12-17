import { DELETED_KEPT_DAYS } from '@shotroom/shared';

/**
 * Photos deleted more than DELETED_KEPT_DAYS ago are removed for good: every stored file (the
 * original and its copies), then the database rows. Until then they wait in Recently deleted.
 */

export interface ExpiredPhoto {
  companyId: string;
  imageId: string;
  /** Every stored file of the photo. */
  storageKeys: string[];
}

export interface PurgeRepo {
  /** Photos deleted before this moment, in every studio, oldest first. */
  listExpired(input: { deletedBefore: Date; limit: number }): Promise<ExpiredPhoto[]>;
  /**
   * Removes the photo's rows (and its place in links and likes), but only if it is still deleted
   * and was deleted before this moment. Returns false otherwise.
   */
  remove(photo: { companyId: string; imageId: string }, deletedBefore: Date): Promise<boolean>;
}

export interface PurgeDeps {
  repo: PurgeRepo;
  deleteFile(key: string): Promise<void>;
  log: { error(message: string, error?: unknown, fields?: Record<string, unknown>): void };
  now?: () => Date;
}

/** Removes expired photos. Returns how many. A photo whose files cannot be removed is tried next time. */
export async function purgeDeletedPhotos(deps: PurgeDeps, limit = 50): Promise<number> {
  const now = deps.now?.() ?? new Date();
  const deletedBefore = new Date(now.getTime() - DELETED_KEPT_DAYS * 24 * 60 * 60 * 1000);
  let purged = 0;
  for (const photo of await deps.repo.listExpired({ deletedBefore, limit })) {
    try {
      // Files first: if this stops halfway, the rows are still there and the next run finishes it.
      for (const key of photo.storageKeys) await deps.deleteFile(key);
      if (await deps.repo.remove(photo, deletedBefore)) purged++;
    } catch (error) {
      deps.log.error('could not remove a deleted photo', error, {
        companyId: photo.companyId,
        imageId: photo.imageId,
      });
    }
  }
  return purged;
}
