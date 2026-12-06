import { describe, expect, it } from 'vitest';
import { visitorId } from './visitor';

function memory() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

describe('visitorId', () => {
  it('keeps the same id in this browser', () => {
    const storage = memory();
    const first = visitorId(storage);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(visitorId(storage)).toBe(first);
  });

  it('replaces a value that is not an id', () => {
    const storage = memory();
    storage.setItem('shotroom.visitor.v1', 'nonsense');
    expect(visitorId(storage)).not.toBe('nonsense');
  });

  it('still works when the browser blocks storage', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    const id = visitorId(blocked);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(visitorId(blocked)).toBe(id);
  });
});
