import { describe, expect, it } from 'vitest';
import { clientDownload, galleryPath, shareUrl, whenReady, type AskForDownload } from './api';

describe('shareUrl', () => {
  it('puts the token after /s/ on the web address', () => {
    expect(shareUrl('abc', 'https://shotroom.test')).toBe('https://shotroom.test/s/abc');
  });
});

describe('galleryPath', () => {
  it("asks under the studio's path when the gallery was opened there", () => {
    expect(galleryPath('tok')).toBe('/public/shares/tok');
    expect(galleryPath({ token: 'tok' })).toBe('/public/shares/tok');
    expect(galleryPath({ token: 'tok', slug: 'rao-studio' })).toBe(
      '/public/g/rao-studio/shares/tok',
    );
  });
});

describe('whenReady', () => {
  const noWait = async () => {};

  it('asks again while the copy is being made, then returns the address', async () => {
    const answers = [
      { status: 'PREPARING' as const },
      { status: 'PREPARING' as const },
      { status: 'READY' as const, url: 'http://storage.test/a', filename: 'a.jpg' },
    ];
    const asked: string[] = [];
    const ask: AskForDownload = async (quality) => {
      asked.push(quality);
      return answers.shift()!;
    };
    expect(await whenReady(ask, 'JPEG_COPY', { wait: noWait })).toEqual({
      url: 'http://storage.test/a',
      filename: 'a.jpg',
    });
    expect(asked).toEqual(['JPEG_COPY', 'JPEG_COPY', 'JPEG_COPY']);
  });

  it('gives up with a plain sentence after a while', async () => {
    const ask: AskForDownload = async () => ({ status: 'PREPARING' });
    await expect(whenReady(ask, 'WEB_COPY', { wait: noWait, tries: 3 })).rejects.toThrow(
      'taking longer than usual',
    );
  });
});

describe('clientDownload', () => {
  it("passes the server's own words on when it refuses", async () => {
    const fetchApi = (async () =>
      new Response(JSON.stringify({ error: 'The studio has not allowed this download.' }), {
        status: 403,
      })) as typeof fetch;
    await expect(clientDownload('tok', 'img', fetchApi)('ORIGINAL')).rejects.toThrow(
      'The studio has not allowed this download.',
    );
  });
});
