import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { UploadImageKind } from '@shotroom/shared';
import { imageVersionKey } from '@shotroom/storage';
import type { ImageReader } from './imaging/reader';
import { extensionFor, gridImage, makeDownloadCopy } from './imaging/variants';
import type { Files, ImageRef } from './process-image';

/** Download copies, and the gallery's grid image for photos processed before it existed. */
export type CopyKind = 'JPEG_COPY' | 'WEB_COPY' | 'GRID';

/** What the worker needs to know before it makes a download copy. */
export interface CopyTarget {
  imageId: string;
  companyId: string;
  kind: UploadImageKind;
  original: { storageKey: string; bytes: number };
  /** The stored preview, which a grid image is made from. Null when the photo has none. */
  preview: { storageKey: string; bytes: number } | null;
  /** The copies this photo already has. */
  existing: CopyKind[];
}

export interface CopyRepo {
  /** A photo of this studio that is uploaded and not deleted, or null. */
  findForCopy(ref: ImageRef): Promise<CopyTarget | null>;
  saveCopy(input: {
    imageId: string;
    companyId: string;
    kind: CopyKind;
    storageKey: string;
    contentType: string;
    bytes: number;
    width: number;
    height: number;
  }): Promise<void>;
}

export interface MakeCopyDeps {
  repo: CopyRepo;
  files: Files;
  reader: ImageReader;
  tempRoot?: string;
}

export type MakeCopyOutcome = 'made' | 'skipped' | 'unavailable';

const STORAGE_NAMES = { JPEG_COPY: 'jpeg-copy', WEB_COPY: 'web-copy', GRID: 'grid' } as const;

/**
 * Makes one download copy of one photo and stores it next to the original. Safe to run twice: a copy
 * that exists, or a photo that is gone, is skipped. A file with no picture to work from is
 * 'unavailable' (the API already tells the client to download the original). Anything else throws,
 * so the queue tries again.
 */
export async function makeCopy(
  deps: MakeCopyDeps,
  ref: ImageRef,
  kind: CopyKind,
): Promise<MakeCopyOutcome> {
  const target = await deps.repo.findForCopy(ref);
  if (!target || target.existing.includes(kind)) return 'skipped';
  if (kind === 'GRID' && !target.preview) return 'unavailable';

  const folder = await mkdtemp(join(deps.tempRoot ?? tmpdir(), 'shotroom-copy-'));
  try {
    const from = kind === 'GRID' ? target.preview! : target.original;
    const path = join(folder, 'source');
    const downloaded = await deps.files.download(from.storageKey, path);
    if (downloaded.bytes !== from.bytes) {
      throw new Error(
        `The stored file is ${downloaded.bytes} bytes but ${from.bytes} were expected.`,
      );
    }
    let copy;
    if (kind === 'GRID') {
      // The preview is already upright and without camera data.
      copy = await gridImage(await readFile(path));
    } else {
      const source = await deps.reader.source(path, target.kind);
      if (!source) return 'unavailable';
      copy = await makeDownloadCopy(source.input, source.rawOrientation, kind);
    }
    const storageKey = imageVersionKey(
      target.companyId,
      target.imageId,
      STORAGE_NAMES[kind],
      extensionFor(copy),
    );
    await deps.files.put(storageKey, copy.buffer, copy.contentType);
    await deps.repo.saveCopy({
      imageId: target.imageId,
      companyId: target.companyId,
      kind,
      storageKey,
      contentType: copy.contentType,
      bytes: copy.buffer.length,
      width: copy.width,
      height: copy.height,
    });
    return 'made';
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
