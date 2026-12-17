import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  LOGO_MAX_BYTES,
  LOGO_MAX_EDGE,
  brandPrefix,
  darkenForWhiteText,
  type ProcessLogoJob,
} from '@shotroom/shared';
import sharp from 'sharp';
import type { Files } from './process-image';

export interface LogoRepo {
  /** The logo upload waiting on this studio's profile, and its current logo. Null: no profile. */
  findUpload(
    companyId: string,
  ): Promise<{ uploadKey: string | null; logoKey: string | null } | null>;
  /**
   * Sets the resized logo, if `uploadKey` is still the upload waiting (a newer upload or a removal
   * wins). Returns whether it was set.
   */
  setLogo(
    companyId: string,
    uploadKey: string,
    logo: { logoKey: string; suggestedAccent: string | null },
  ): Promise<boolean>;
  /** Forgets an upload that cannot be used, so the settings screen stops waiting for it. */
  dropUpload(companyId: string, uploadKey: string): Promise<void>;
}

export interface LogoDeps {
  repo: LogoRepo;
  files: Files & { remove(key: string): Promise<void> };
  tempRoot?: string;
}

export type LogoOutcome = 'set' | 'skipped' | 'unreadable';

/** A square-ish logo, at most LOGO_MAX_EDGE on its longest side, as WebP with its transparency. */
export async function resizeLogo(input: Buffer): Promise<Buffer> {
  return sharp(input, { limitInputPixels: 50_000_000 })
    .rotate()
    .resize(LOGO_MAX_EDGE, LOGO_MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 90, alphaQuality: 100 })
    .toBuffer();
}

/**
 * The logo's main colour, or null when it has none of its own (black, white, grey, or mostly
 * transparent). Pixels are grouped into coarse colour bins; near-neutral and see-through pixels are
 * left out, and each bin counts its pixels weighted by how vivid they are, so a small bright mark
 * beats a large muddy background. The winner is the average of its bin's pixels.
 */
export async function logoColour(input: Buffer): Promise<string | null> {
  const { data, info } = await sharp(input)
    // Nearest-neighbour: only colours the logo really has, no blends from resampling.
    .resize(64, 64, { fit: 'inside', kernel: 'nearest' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const bins = new Map<number, { weight: number; r: number; g: number; b: number; n: number }>();
  let opaque = 0;
  let coloured = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    const [r, g, b, a] = [data[i]!, data[i + 1]!, data[i + 2]!, data[i + 3]!];
    if (a < 128) continue;
    opaque++;
    const max = Math.max(r, g, b);
    const range = max - Math.min(r, g, b);
    // Greys, near-white and near-black have almost no spread between channels.
    if (range < 48 || max < 40) continue;
    coloured++;
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const bin = bins.get(key) ?? { weight: 0, r: 0, g: 0, b: 0, n: 0 };
    bin.weight += range / max;
    bin.r += r;
    bin.g += g;
    bin.b += b;
    bin.n++;
    bins.set(key, bin);
  }
  // A few stray coloured pixels (anti-aliasing at a black logo's edges) are not a colour.
  if (opaque === 0 || coloured / opaque < 0.03) return null;
  let best: { weight: number; r: number; g: number; b: number; n: number } | null = null;
  for (const bin of bins.values()) if (!best || bin.weight > best.weight) best = bin;
  if (!best) return null;
  const hex = (v: number) =>
    Math.round(v / best.n)
      .toString(16)
      .padStart(2, '0');
  return `#${hex(best.r)}${hex(best.g)}${hex(best.b)}`.toUpperCase();
}

/**
 * Resizes a studio's uploaded logo and sets it on the profile. The job names the studio; the upload
 * must be under that studio's brand folder and be the one its profile is waiting for, so a job can
 * never put one studio's file on another's profile. Safe to run twice.
 */
export async function processLogo(deps: LogoDeps, job: ProcessLogoJob): Promise<LogoOutcome> {
  const { companyId, uploadKey } = job;
  if (!uploadKey.startsWith(brandPrefix(companyId)) || uploadKey.includes('..')) return 'skipped';
  const profile = await deps.repo.findUpload(companyId);
  if (!profile || profile.uploadKey !== uploadKey) return 'skipped';

  const folder = await mkdtemp(join(deps.tempRoot ?? tmpdir(), 'shotroom-logo-'));
  try {
    const path = join(folder, 'upload');
    const downloaded = await deps.files.download(uploadKey, path);
    if (downloaded.bytes > LOGO_MAX_BYTES) {
      await deps.repo.dropUpload(companyId, uploadKey);
      return 'unreadable';
    }
    let resized: Buffer;
    try {
      resized = await resizeLogo(await readFile(path));
    } catch {
      // Not a picture sharp can read: the settings screen shows the old logo again.
      await deps.repo.dropUpload(companyId, uploadKey);
      await deps.files.remove(uploadKey).catch(() => {});
      return 'unreadable';
    }
    const logoKey = `${brandPrefix(companyId)}logo-${randomUUID()}.webp`;
    await deps.files.put(logoKey, resized, 'image/webp');
    // The suggestion is the logo's colour made dark enough for white button text.
    const colour = await logoColour(resized);
    const suggestedAccent = colour ? darkenForWhiteText(colour) : null;
    if (!(await deps.repo.setLogo(companyId, uploadKey, { logoKey, suggestedAccent }))) {
      await deps.files.remove(logoKey).catch(() => {});
      return 'skipped';
    }
    // The upload and the logo it replaces are no longer used.
    await deps.files.remove(uploadKey).catch(() => {});
    if (profile.logoKey) await deps.files.remove(profile.logoKey).catch(() => {});
    return 'set';
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
