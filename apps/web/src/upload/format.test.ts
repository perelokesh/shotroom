import { describe, expect, it } from 'vitest';
import { formatBytes } from './format';

describe('formatBytes', () => {
  it('uses the largest sensible unit', () => {
    expect(formatBytes(900)).toBe('900 B');
    expect(formatBytes(1500)).toBe('1.5 KB');
    expect(formatBytes(73_400_320)).toBe('73.4 MB');
    expect(formatBytes(1_000_000_000)).toBe('1.0 GB');
  });
});
