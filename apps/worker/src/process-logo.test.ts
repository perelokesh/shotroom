import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { contrastWithWhite } from '@shotroom/shared';
import { logoColour, processLogo, resizeLogo, type LogoDeps } from './process-logo';

const STUDIO = '0198f0e0-0000-7000-8000-0000000000c0';
const OTHER = '0198f0e0-0000-7000-8000-0000000000c1';
const UPLOAD = `brand/${STUDIO}/upload-1.png`;

async function png(width: number, height: number) {
  return sharp({
    create: { width, height, channels: 4, background: { r: 20, g: 60, b: 120, alpha: 0.5 } },
  })
    .png()
    .toBuffer();
}

function setup(file: Buffer, waiting: string | null = UPLOAD, current: string | null = null) {
  const stored = new Map<string, Buffer>();
  const removed: string[] = [];
  const profile = {
    uploadKey: waiting,
    logoKey: current,
    suggestedAccent: null as string | null,
  };
  const deps: LogoDeps = {
    repo: {
      findUpload: async (companyId) =>
        companyId === STUDIO ? { uploadKey: profile.uploadKey, logoKey: profile.logoKey } : null,
      setLogo: async (companyId, uploadKey, logo) => {
        if (companyId !== STUDIO || profile.uploadKey !== uploadKey) return false;
        Object.assign(profile, logo, { uploadKey: null });
        return true;
      },
      dropUpload: async () => {
        profile.uploadKey = null;
      },
    },
    files: {
      download: async (_key, path) => {
        await writeFile(path, file);
        return { bytes: file.length, sha256: 'x' };
      },
      put: async (key, body) => {
        stored.set(key, body);
      },
      remove: async (key) => {
        removed.push(key);
      },
    },
  };
  return { deps, stored, removed, profile };
}

describe('resizeLogo', () => {
  it('makes a WebP of at most 512 px that keeps its transparency, and never enlarges', async () => {
    const big = await sharp(await resizeLogo(await png(2000, 1000))).metadata();
    expect([big.format, big.width, big.height, big.hasAlpha]).toEqual(['webp', 512, 256, true]);
    const small = await sharp(await resizeLogo(await png(120, 80))).metadata();
    expect([small.width, small.height]).toEqual([120, 80]);
  });
});

describe('processLogo', () => {
  it("sets the resized logo under the studio's brand folder and removes the upload and the old logo", async () => {
    const { deps, stored, removed, profile } = setup(await png(900, 900), UPLOAD, 'brand/old.webp');
    expect(await processLogo(deps, { companyId: STUDIO, uploadKey: UPLOAD })).toBe('set');
    expect(profile.logoKey).toMatch(new RegExp(`^brand/${STUDIO}/logo-.+\\.webp$`));
    expect(stored.has(profile.logoKey!)).toBe(true);
    expect(removed).toEqual([UPLOAD, 'brand/old.webp']);
  });

  it("refuses a file outside the job's own studio folder", async () => {
    const { deps, stored } = setup(await png(10, 10));
    const theirs = `brand/${OTHER}/upload-1.png`;
    expect(await processLogo(deps, { companyId: STUDIO, uploadKey: theirs })).toBe('skipped');
    expect(await processLogo(deps, { companyId: OTHER, uploadKey: UPLOAD })).toBe('skipped');
    expect(stored.size).toBe(0);
  });

  it('skips an upload that a newer one (or a removal) replaced', async () => {
    const { deps, stored } = setup(await png(10, 10), `brand/${STUDIO}/upload-2.png`);
    expect(await processLogo(deps, { companyId: STUDIO, uploadKey: UPLOAD })).toBe('skipped');
    expect(stored.size).toBe(0);
  });

  it('gives up on a file that is not a picture, so the screen stops waiting', async () => {
    const { deps, profile } = setup(Buffer.from('not a picture'));
    expect(await processLogo(deps, { companyId: STUDIO, uploadKey: UPLOAD })).toBe('unreadable');
    expect(profile.uploadKey).toBeNull();
  });
});

/** A logo: a coloured mark of this colour on a white square, with see-through corners. */
async function mark(colour: { r: number; g: number; b: number }, share = 0.3) {
  const size = 200;
  const side = Math.round(size * Math.sqrt(share));
  const square = await sharp({
    create: { width: side, height: side, channels: 4, background: { ...colour, alpha: 1 } },
  })
    .png()
    .toBuffer();
  return sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .composite([{ input: square, gravity: 'center' }])
    .png()
    .toBuffer();
}

describe('logoColour', () => {
  it("finds the mark's colour, not the white around it", async () => {
    expect(await logoColour(await mark({ r: 31, g: 78, b: 121 }))).toBe('#1F4E79');
  });

  it('finds nothing in a black, white or grey logo', async () => {
    expect(await logoColour(await mark({ r: 0, g: 0, b: 0 }))).toBeNull();
    expect(await logoColour(await mark({ r: 128, g: 128, b: 128 }))).toBeNull();
    expect(await logoColour(await png(50, 50))).not.toBeNull(); // the test png is blue
  });
});

describe('the suggested accent', () => {
  it('is saved with the logo, darkened for white text', async () => {
    const { deps, profile } = setup(await mark({ r: 245, g: 197, b: 24 }), UPLOAD);
    expect(await processLogo(deps, { companyId: STUDIO, uploadKey: UPLOAD })).toBe('set');
    expect(profile.suggestedAccent).toMatch(/^#[0-9A-F]{6}$/);
    expect(contrastWithWhite(profile.suggestedAccent!)).toBeGreaterThanOrEqual(4.5);
  });

  it('is null for a logo without a colour', async () => {
    const { deps, profile } = setup(await mark({ r: 20, g: 20, b: 20 }), UPLOAD);
    await processLogo(deps, { companyId: STUDIO, uploadKey: UPLOAD });
    expect(profile.logoKey).not.toBeNull();
    expect(profile.suggestedAccent).toBeNull();
  });
});
