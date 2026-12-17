import { describe, expect, it } from 'vitest';
import {
  FREE_DOWNLOADS_ONLY_OUTSIDE_PRODUCTION,
  PAYMENTS_NOT_BUILT,
  assertDownloadsCanStart,
  defaultDownloadPolicy,
} from './download-policy';
import type { DownloadSource, LinkRow } from './shares';

const link: LinkRow = {
  companyId: 'studio-alice',
  studioSlug: 'alice-studio',
  expiresAt: null,
  revokedAt: null,
  downloads: ['ORIGINAL'],
  checkedAt: new Date(),
};
const image: DownloadSource = {
  companyId: 'studio-alice',
  imageId: 'a',
  filename: 'IMG_0412.CR3',
  originalKey: 'orig/a',
  canMakeCopies: true,
  copies: {},
};
const visitor = { visitorId: null, quality: 'ORIGINAL' as const };

describe('defaultDownloadPolicy', () => {
  it('allows free downloads outside production while payments are off', () => {
    for (const NODE_ENV of ['development', 'test'] as const) {
      const policy = defaultDownloadPolicy({ NODE_ENV, PAYMENTS_ENABLED: false });
      expect(policy.canDownload(link, image, visitor)).toEqual({ allowed: true });
    }
  });

  it('refuses in production', () => {
    const policy = defaultDownloadPolicy({ NODE_ENV: 'production', PAYMENTS_ENABLED: false });
    expect(policy.canDownload(link, image, visitor)).toEqual({
      allowed: false,
      reason: FREE_DOWNLOADS_ONLY_OUTSIDE_PRODUCTION,
    });
  });

  it('refuses when payments are switched on, since they are not built', () => {
    for (const NODE_ENV of ['development', 'production'] as const) {
      const policy = defaultDownloadPolicy({ NODE_ENV, PAYMENTS_ENABLED: true });
      expect(policy.canDownload(link, image, visitor)).toEqual({
        allowed: false,
        reason: PAYMENTS_NOT_BUILT,
      });
    }
  });
});

describe('assertDownloadsCanStart', () => {
  it('refuses production without payments, with a message that says why', () => {
    expect(() =>
      assertDownloadsCanStart({ NODE_ENV: 'production', PAYMENTS_ENABLED: false }),
    ).toThrow(/NODE_ENV=production with PAYMENTS_ENABLED=false/);
  });

  it('lets every other combination start', () => {
    expect(() =>
      assertDownloadsCanStart({ NODE_ENV: 'development', PAYMENTS_ENABLED: false }),
    ).not.toThrow();
    expect(() =>
      assertDownloadsCanStart({ NODE_ENV: 'test', PAYMENTS_ENABLED: true }),
    ).not.toThrow();
    expect(() =>
      assertDownloadsCanStart({ NODE_ENV: 'production', PAYMENTS_ENABLED: true }),
    ).not.toThrow();
  });
});
