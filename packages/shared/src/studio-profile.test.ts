import { describe, expect, it } from 'vitest';
import { PRODUCT_NAME } from './brand';
import {
  ACCENT_MIN_CONTRAST,
  RESERVED_SLUGS,
  contrastWithWhite,
  darkenForWhiteText,
  formatRatio,
  isReservedSlug,
  slugSchema,
  updateStudioProfileRequestSchema,
} from './studio-profile';

describe('PRODUCT_NAME', () => {
  it('is the one place the product is named', () => {
    expect(PRODUCT_NAME).toBe('Shootroom');
  });
});

describe('contrastWithWhite', () => {
  it('follows WCAG: black is 21:1, white is 1:1', () => {
    expect(contrastWithWhite('#000000')).toBeCloseTo(21, 5);
    expect(contrastWithWhite('#FFFFFF')).toBeCloseTo(1, 5);
  });

  it('puts #767676 just over the 4.5:1 line and #777777 just under', () => {
    expect(contrastWithWhite('#767676')).toBeGreaterThanOrEqual(ACCENT_MIN_CONTRAST);
    expect(contrastWithWhite('#777777')).toBeLessThan(ACCENT_MIN_CONTRAST);
  });

  it('reads lower-case colours the same', () => {
    expect(contrastWithWhite('#1f4e79')).toBe(contrastWithWhite('#1F4E79'));
  });

  it('never rounds a refused ratio up to the limit', () => {
    expect(formatRatio(4.4999)).toBe(4.49);
    expect(formatRatio(contrastWithWhite('#777777'))).toBe(4.47);
  });
});

describe('studio addresses', () => {
  it('reserves the names the platform needs, whatever the case', () => {
    for (const slug of ['www', 'api', 'app', 'admin', 'g', 's', 'shootroom', 'shotroom']) {
      expect(RESERVED_SLUGS).toContain(slug);
    }
    expect(isReservedSlug('Admin')).toBe(true);
    expect(isReservedSlug('rao-studio')).toBe(false);
  });

  it('takes one host label of 3 to 40 letters, digits and single hyphens', () => {
    for (const slug of ['rao', 'rao-studio', 'studio-42', 'a'.repeat(40)]) {
      expect(slugSchema.safeParse(slug).success).toBe(true);
    }
    for (const slug of [
      'ab',
      'a'.repeat(41),
      '-rao',
      'rao-',
      'rao--studio',
      'rao studio',
      'rao.studio',
      'Rao_Studio',
    ]) {
      expect(slugSchema.safeParse(slug).success).toBe(false);
    }
  });

  it('lower-cases what it accepts', () => {
    expect(slugSchema.parse('Rao-Studio')).toBe('rao-studio');
  });
});

describe('updateStudioProfileRequestSchema', () => {
  it('turns empty optional text into null, and needs at least one change', () => {
    expect(updateStudioProfileRequestSchema.parse({ tagline: '' })).toEqual({ tagline: null });
    expect(updateStudioProfileRequestSchema.safeParse({}).success).toBe(false);
  });

  it('takes only #rrggbb accents, or null to clear', () => {
    expect(updateStudioProfileRequestSchema.safeParse({ accentColor: '#1F4E79' }).success).toBe(
      true,
    );
    expect(updateStudioProfileRequestSchema.safeParse({ accentColor: null }).success).toBe(true);
    expect(updateStudioProfileRequestSchema.safeParse({ accentColor: 'navy' }).success).toBe(false);
  });
});

describe('darkenForWhiteText', () => {
  it('keeps a colour that already passes', () => {
    expect(darkenForWhiteText('#1f4e79')).toBe('#1F4E79');
  });

  it('darkens a light colour just until white text passes, keeping its hue', () => {
    for (const light of ['#F5C518', '#00C2A8', '#FF7A59', '#8EC5FF', '#FFFFFF']) {
      const dark = darkenForWhiteText(light);
      expect(contrastWithWhite(dark)).toBeGreaterThanOrEqual(4.5);
      // Not much darker than needed.
      expect(contrastWithWhite(dark)).toBeLessThan(4.9);
    }
    // Yellow stays a gold: more red than blue, more green than blue.
    const gold = darkenForWhiteText('#F5C518');
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(gold.slice(i, i + 2), 16)) as [
      number,
      number,
      number,
    ];
    expect(r).toBeGreaterThan(b);
    expect(g).toBeGreaterThan(b);
  });
});
