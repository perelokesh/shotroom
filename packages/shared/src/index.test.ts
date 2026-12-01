import { describe, expect, it } from 'vitest';
import { downloadQualitySchema, imageKindFromFilename, readinessSchema } from './index';

describe('imageKindFromFilename', () => {
  it.each([
    ['IMG_0412.CR3', 'RAW'],
    ['DSC_0001.nef', 'RAW'],
    ['wedding.JPG', 'JPEG'],
    ['photo.jpeg', 'JPEG'],
    ['IMG_8841.HEIC', 'HEIC'],
  ])('%s is %s', (name, kind) => {
    expect(imageKindFromFilename(name)).toBe(kind);
  });

  it('rejects unsupported and extension-less files', () => {
    expect(imageKindFromFilename('notes.txt')).toBeNull();
    expect(imageKindFromFilename('README')).toBeNull();
  });
});

describe('schemas', () => {
  it('accepts the three download qualities only', () => {
    expect(downloadQualitySchema.safeParse('ORIGINAL').success).toBe(true);
    expect(downloadQualitySchema.safeParse('PRINT').success).toBe(false);
  });

  it('parses a readiness payload', () => {
    const parsed = readinessSchema.safeParse({
      status: 'ok',
      checks: { database: { ok: true }, storage: { ok: true } },
    });
    expect(parsed.success).toBe(true);
  });
});
