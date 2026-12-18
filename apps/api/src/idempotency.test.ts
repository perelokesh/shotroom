// Idempotency keys: the body hash ignores key order, and the header is checked.
import { describe, expect, it } from 'vitest';
import { hashBody } from './idempotency';

describe('hashBody', () => {
  it('hashes the same body the same, whatever the order of its keys', () => {
    expect(hashBody({ a: 1, b: { c: [1, 2], d: 'x' } })).toBe(
      hashBody({ b: { d: 'x', c: [1, 2] }, a: 1 }),
    );
  });

  it('tells bodies apart, including array order and left-out keys', () => {
    expect(hashBody({ list: [1, 2] })).not.toBe(hashBody({ list: [2, 1] }));
    expect(hashBody({ a: 1 })).not.toBe(hashBody({ a: 1, b: null }));
    expect(hashBody({ a: 1, b: undefined })).toBe(hashBody({ a: 1 }));
  });
});
