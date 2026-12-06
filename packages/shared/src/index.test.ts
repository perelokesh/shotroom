import { describe, expect, it } from 'vitest';
import { downloadQualitySchema, readinessSchema } from './index';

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
