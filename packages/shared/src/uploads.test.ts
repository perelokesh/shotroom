import { describe, expect, it } from 'vitest';
import {
  UPLOAD_MAX_FILE_BYTES,
  UPLOAD_PART_SIZE,
  completeUploadRequestSchema,
  createUploadRequestSchema,
  partCountForSize,
  uploadExtension,
  uploadKindFromFilename,
} from './uploads';

describe('uploadKindFromFilename', () => {
  it('accepts JPEG and RAW files in any letter case', () => {
    expect(uploadKindFromFilename('IMG_0001.JPG')).toBe('JPEG');
    expect(uploadKindFromFilename('wedding.jpeg')).toBe('JPEG');
    expect(uploadKindFromFilename('DSC00042.ARW')).toBe('RAW');
    expect(uploadKindFromFilename('IMG_9999.cr3')).toBe('RAW');
  });

  it('accepts iPhone HEIC and HEIF files', () => {
    expect(uploadKindFromFilename('IMG_0001.HEIC')).toBe('HEIC');
    expect(uploadKindFromFilename('IMG_0002.heif')).toBe('HEIC');
  });

  it('does not accept anything that is not a photo', () => {
    expect(uploadKindFromFilename('notes.txt')).toBeNull();
    expect(uploadKindFromFilename('no-extension')).toBeNull();
    expect(uploadKindFromFilename('photo.jpg.exe')).toBeNull();
  });
});

describe('uploadExtension', () => {
  it('returns the lower-case extension', () => {
    expect(uploadExtension('A.NEF')).toBe('nef');
    expect(uploadExtension('a.png')).toBeNull();
  });
});

describe('partCountForSize', () => {
  it('uses one part for small files and rounds up for large ones', () => {
    expect(partCountForSize(1)).toBe(1);
    expect(partCountForSize(UPLOAD_PART_SIZE)).toBe(1);
    expect(partCountForSize(UPLOAD_PART_SIZE + 1)).toBe(2);
    expect(partCountForSize(300 * 1024 * 1024)).toBe(10);
    expect(partCountForSize(UPLOAD_MAX_FILE_BYTES)).toBe(32);
  });
});

describe('request schemas', () => {
  it('rejects empty names, zero sizes and files over the limit', () => {
    expect(createUploadRequestSchema.safeParse({ filename: '', bytes: 10 }).success).toBe(false);
    expect(createUploadRequestSchema.safeParse({ filename: 'a.jpg', bytes: 0 }).success).toBe(
      false,
    );
    expect(
      createUploadRequestSchema.safeParse({ filename: 'a.jpg', bytes: UPLOAD_MAX_FILE_BYTES + 1 })
        .success,
    ).toBe(false);
    expect(createUploadRequestSchema.safeParse({ filename: 'a.jpg', bytes: 1234 }).success).toBe(
      true,
    );
  });

  it('needs at least one finished part to complete an upload', () => {
    expect(completeUploadRequestSchema.safeParse({ parts: [] }).success).toBe(false);
    expect(
      completeUploadRequestSchema.safeParse({ parts: [{ partNumber: 1, etag: '"abc"' }] }).success,
    ).toBe(true);
  });
});
