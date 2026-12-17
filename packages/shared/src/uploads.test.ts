import { describe, expect, it } from 'vitest';
import {
  UPLOAD_MAX_FILE_BYTES,
  UPLOAD_PART_SIZE,
  completeUploadRequestSchema,
  createUploadRequestSchema,
  partCountForSize,
  uploadExtension,
  UPLOAD_EXTENSIONS,
  uploadKindFromFilename,
  uploadRefusal,
} from './uploads';

describe('uploadKindFromFilename', () => {
  it('accepts JPEG and RAW files in any letter case', () => {
    expect(uploadKindFromFilename('IMG_0001.JPG')).toBe('JPEG');
    expect(uploadKindFromFilename('wedding.jpeg')).toBe('JPEG');
    expect(uploadKindFromFilename('DSC00042.ARW')).toBe('RAW');
    expect(uploadKindFromFilename('IMG_9999.cr3')).toBe('RAW');
  });

  it('takes JPEG and RAW only', () => {
    expect([...UPLOAD_EXTENSIONS].sort()).toEqual(
      ['arw', 'cr2', 'cr3', 'dng', 'jpeg', 'jpg', 'nef', 'orf', 'raf', 'rw2'].sort(),
    );
    expect(uploadKindFromFilename('IMG_0001.HEIC')).toBeNull();
    expect(uploadKindFromFilename('IMG_0002.heif')).toBeNull();
  });

  it('does not accept anything that is not a photo', () => {
    expect(uploadKindFromFilename('notes.txt')).toBeNull();
    expect(uploadKindFromFilename('no-extension')).toBeNull();
    expect(uploadKindFromFilename('photo.jpg.exe')).toBeNull();
  });
});

describe('uploadRefusal', () => {
  it('tells a phone picture to come back as JPEG or RAW', () => {
    for (const name of ['IMG_0001.HEIC', 'IMG_0002.heic', 'IMG_0003.HEIF', 'x.heif']) {
      expect(uploadRefusal(name)).toBe('Set your camera to save JPEG or RAW, then upload again.');
    }
  });

  it('names the types that work for anything else, and says nothing for a photo', () => {
    expect(uploadRefusal('notes.txt')).toMatch(/Upload JPEG or RAW files \(\.jpg, \.jpeg, \.cr2/);
    expect(uploadRefusal('no-extension')).toMatch(/not supported/);
    expect(uploadRefusal('IMG_0001.JPG')).toBeNull();
    expect(uploadRefusal('DSC00042.ARW')).toBeNull();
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
  const projectId = '0198f0e0-1234-7abc-8def-000000000001';
  const upload = (fields: object) => createUploadRequestSchema.safeParse({ projectId, ...fields });

  it('rejects empty names, zero sizes and files over the limit', () => {
    expect(upload({ filename: '', bytes: 10 }).success).toBe(false);
    expect(upload({ filename: 'a.jpg', bytes: 0 }).success).toBe(false);
    expect(upload({ filename: 'a.jpg', bytes: UPLOAD_MAX_FILE_BYTES + 1 }).success).toBe(false);
    expect(upload({ filename: 'a.jpg', bytes: 1234 }).success).toBe(true);
  });

  it('needs the project of the photo', () => {
    expect(createUploadRequestSchema.safeParse({ filename: 'a.jpg', bytes: 1 }).success).toBe(
      false,
    );
    expect(upload({ projectId: 'wedding', filename: 'a.jpg', bytes: 1 }).success).toBe(false);
  });

  it('needs at least one finished part to complete an upload', () => {
    expect(completeUploadRequestSchema.safeParse({ parts: [] }).success).toBe(false);
    expect(
      completeUploadRequestSchema.safeParse({ parts: [{ partNumber: 1, etag: '"abc"' }] }).success,
    ).toBe(true);
  });
});
