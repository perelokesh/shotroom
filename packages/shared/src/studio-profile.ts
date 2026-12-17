import { z } from 'zod';

/**
 * Addresses no studio may take: each studio's galleries live at {slug}.<platform domain> and at
 * /g/{slug}, so these would collide with the platform's own hosts and pages, or pass for it.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'about',
  'account',
  'accounts',
  'admin',
  'api',
  'app',
  'assets',
  'auth',
  'billing',
  'blog',
  'cdn',
  'dashboard',
  'dev',
  'docs',
  'download',
  'downloads',
  'email',
  'files',
  'g',
  'gallery',
  'help',
  'login',
  'logout',
  'mail',
  'media',
  'new',
  'pricing',
  'public',
  's',
  'security',
  'settings',
  'shootroom',
  'shotroom',
  'signin',
  'signup',
  'staging',
  'static',
  'status',
  'studio',
  'studios',
  'support',
  'test',
  'www',
]);

export const SLUG_MIN_LENGTH = 3;
export const SLUG_MAX_LENGTH = 40;

/** Lower-case letters, digits and single hyphens; no hyphen at either end. One DNS label. */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug.toLowerCase());
}

/** A studio's web address part. Checks the shape only; whether it is reserved is a separate answer. */
export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(SLUG_MIN_LENGTH)
  .max(SLUG_MAX_LENGTH)
  .regex(SLUG_PATTERN);

/** "#1F6FEB" or "#1f6feb". Short forms (#fff) are not accepted: one spelling per colour. */
export const HEX_COLOUR = /^#[0-9a-fA-F]{6}$/;

/** The least contrast white text needs on the accent colour (WCAG AA for body text). */
export const ACCENT_MIN_CONTRAST = 4.5;

/** Relative luminance of a #rrggbb colour, as WCAG defines it. */
export function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** Contrast between white and a #rrggbb colour, from 1 (white) to 21 (black). */
export function contrastWithWhite(hex: string): number {
  return 1.05 / (luminance(hex) + 0.05);
}

/** Rounded down to two places, so a colour shown as 4.50 never passes when it is 4.499. */
export function formatRatio(ratio: number): number {
  return Math.floor(ratio * 100) / 100;
}

const toHex = (r: number, g: number, b: number) =>
  '#' +
  [r, g, b]
    .map((v) =>
      Math.round(Math.min(255, Math.max(0, v)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase();

function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map(
    (offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255,
  ) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === r
      ? ((g - b) / d + (g < b ? 6 : 0)) / 6
      : max === g
        ? ((b - r) / d + 2) / 6
        : ((r - g) / d + 4) / 6;
  return [h, s, l];
}

function fromHsl(h: number, s: number, l: number): string {
  if (s === 0) return toHex(l * 255, l * 255, l * 255);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  return toHex(channel(h + 1 / 3) * 255, channel(h) * 255, channel(h - 1 / 3) * 255);
}

/**
 * The same hue, made just dark enough for white text (ACCENT_MIN_CONTRAST). A colour that already
 * passes comes back as it is (upper-cased), so a logo's own navy stays its navy and a logo's yellow
 * becomes a deep gold rather than being refused.
 */
export function darkenForWhiteText(hex: string): string {
  const colour = hex.toUpperCase();
  if (contrastWithWhite(colour) >= ACCENT_MIN_CONTRAST) return colour;
  const [h, s, l] = toHsl(colour);
  for (let lightness = l; lightness > 0; lightness -= 0.005) {
    const candidate = fromHsl(h, s, lightness);
    if (contrastWithWhite(candidate) >= ACCENT_MIN_CONTRAST) return candidate;
  }
  return '#000000';
}

/** The studio as clients see it: on galleries, and in the "via" line of emails. */
export const publicStudioSchema = z.object({
  slug: z.string(),
  displayName: z.string(),
  tagline: z.string().nullable(),
  /**
   * #rrggbb, or null for the platform's own ink colour. Only buttons and links use it. For clients
   * this is the owner's choice, or else the colour suggested from the logo.
   */
  accentColor: z.string().nullable(),
  logoUrl: z.string().nullable(),
});
export type PublicStudio = z.infer<typeof publicStudioSchema>;

/** Everything the studio settings screen shows. */
export const studioProfileSchema = publicStudioSchema.extend({
  /** Here, the owner's own choice only: null when they have not picked one. */
  accentColor: z.string().nullable(),
  /**
   * The logo's main colour, darkened until white text on it passes ACCENT_MIN_CONTRAST. Galleries
   * use it while the owner has not picked an accent. Null without a logo, or for a logo with no
   * colour of its own (black, white, grey).
   */
  suggestedAccent: z.string().nullable(),
  contactEmail: z.string().nullable(),
  contactPhone: z.string().nullable(),
  website: z.string().nullable(),
  /** True while a new logo is being resized; the old one (if any) still shows until then. */
  logoProcessing: z.boolean(),
});
export type StudioProfile = z.infer<typeof studioProfileSchema>;

export const studioProfileResponseSchema = z.object({ profile: studioProfileSchema });
export type StudioProfileResponse = z.infer<typeof studioProfileResponseSchema>;

/** Optional text: an empty string clears it. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable();

/**
 * What the owner may change. Leave a field out to keep it. The accent colour's contrast is checked by
 * the API, which answers with the ratio when it is too low.
 */
export const updateStudioProfileRequestSchema = z
  .object({
    displayName: z.string().trim().min(2).max(80),
    tagline: optionalText(140),
    accentColor: z.string().regex(HEX_COLOUR).nullable(),
    contactEmail: z
      .union([z.literal(''), z.email().max(254)])
      .transform((value) => (value === '' ? null : value.toLowerCase()))
      .nullable(),
    contactPhone: optionalText(40),
    website: z
      .union([z.literal(''), z.url({ protocol: /^https?$/ }).max(300)])
      .transform((value) => (value === '' ? null : value))
      .nullable(),
    /** True removes the logo. */
    removeLogo: z.literal(true),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Change at least one thing.');
export type UpdateStudioProfileRequest = z.input<typeof updateStudioProfileRequestSchema>;

/** The 400 answer when the accent colour is too light for white text. */
export const accentRefusedSchema = z.object({ error: z.string(), ratio: z.number() });

export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
/** The logo is resized by the worker so its longest side is this many pixels, as WebP. */
export const LOGO_MAX_EDGE = 512;
export const LOGO_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

export const logoUploadRequestSchema = z.object({
  contentType: z.enum(LOGO_CONTENT_TYPES),
  bytes: z.number().int().min(1).max(LOGO_MAX_BYTES),
});
export type LogoUploadRequest = z.infer<typeof logoUploadRequestSchema>;

/** PUT the file to `url` with these headers, then send `key` to finish. */
export const logoUploadResponseSchema = z.object({
  url: z.string(),
  key: z.string(),
  headers: z.record(z.string(), z.string()),
});
export type LogoUploadResponse = z.infer<typeof logoUploadResponseSchema>;

export const finishLogoRequestSchema = z.object({ key: z.string().min(1).max(300) });
