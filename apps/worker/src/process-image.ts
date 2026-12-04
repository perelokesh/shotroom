import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { UploadImageKind } from '@shotroom/shared';
import { imageVersionKey, type DownloadResult } from '@shotroom/storage';
import type { Copy } from './imaging/variants';
import type { ImageReader } from './imaging/reader';

/** What the worker needs to know about a photo before it starts. */
export interface ImageToProcess {
  imageId: string;
  companyId: string;
  kind: UploadImageKind;
  status: 'UPLOADING' | 'UPLOADED' | 'FAILED';
  processedAt: Date | null;
  original: { storageKey: string; bytes: number };
}

/** One stored copy, ready to be written to the database. */
export interface StoredCopy {
  storageKey: string;
  bytes: number;
  width: number;
  height: number;
}

export interface ProcessedImage {
  imageId: string;
  companyId: string;
  sha256: string;
  width: number | null;
  height: number | null;
  takenAt: Date | null;
  /** A sentence a person can read when the copies could not be made. Null when all went well. */
  problem: string | null;
  preview: StoredCopy | null;
  thumbnail: StoredCopy | null;
}

/** Everything the worker needs from the database. Kept small so tests can use an in-memory copy. */
export interface ProcessingRepo {
  find(imageId: string): Promise<ImageToProcess | null>;
  /** Saves the result of one photo in one step, and marks the photo as finished. */
  save(result: ProcessedImage): Promise<void>;
  /** Marks a photo as finished without copies, after the worker gave up on it. */
  giveUp(imageId: string, problem: string): Promise<void>;
  /** Uploaded photos nobody has processed, and that have waited at least this long. */
  listWaiting(input: { olderThanSeconds: number; limit: number }): Promise<string[]>;
}

/** Storage, as the worker uses it. */
export interface Files {
  download(key: string, path: string): Promise<DownloadResult>;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
}

export interface ProcessDeps {
  repo: ProcessingRepo;
  files: Files;
  reader: ImageReader;
  /** Where originals are copied to while they are read. Defaults to the system's temporary folder. */
  tempRoot?: string;
}

export type ProcessOutcome = 'processed' | 'skipped';

/**
 * Reads the stored original, works out its SHA-256, makes the preview and the thumbnail, and saves
 * everything in one step. Safe to run twice for the same photo: a photo that is already finished
 * (or is not fully uploaded) is skipped.
 *
 * A photo whose copies cannot be made (a RAW file with no preview inside) is still finished: the hash
 * is saved and `problem` says why there is no thumbnail. Anything else that goes wrong (storage down,
 * a stored file of the wrong size) throws, so the queue tries again.
 */
export async function processImage(deps: ProcessDeps, imageId: string): Promise<ProcessOutcome> {
  const image = await deps.repo.find(imageId);
  if (!image || image.status !== 'UPLOADED' || image.processedAt) return 'skipped';

  const folder = await mkdtemp(join(deps.tempRoot ?? tmpdir(), 'shootroom-'));
  try {
    const path = join(folder, 'original');
    const downloaded = await deps.files.download(image.original.storageKey, path);
    if (downloaded.bytes !== image.original.bytes) {
      throw new Error(
        `The stored original is ${downloaded.bytes} bytes but ${image.original.bytes} were expected.`,
      );
    }

    const analysis = await deps.reader.read(path, image.kind);

    const store = async (kind: 'preview' | 'thumbnail', copy: Copy): Promise<StoredCopy> => {
      const storageKey = imageVersionKey(image.companyId, image.imageId, kind, 'jpg');
      await deps.files.put(storageKey, copy.buffer, 'image/jpeg');
      return { storageKey, bytes: copy.buffer.length, width: copy.width, height: copy.height };
    };
    const preview = analysis.copies ? await store('preview', analysis.copies.preview) : null;
    const thumbnail = analysis.copies ? await store('thumbnail', analysis.copies.thumbnail) : null;

    await deps.repo.save({
      imageId: image.imageId,
      companyId: image.companyId,
      sha256: downloaded.sha256,
      width: analysis.width,
      height: analysis.height,
      takenAt: analysis.takenAt,
      problem: analysis.problem,
      preview,
      thumbnail,
    });
    return 'processed';
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
