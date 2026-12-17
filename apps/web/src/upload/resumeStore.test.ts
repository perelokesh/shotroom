import { describe, expect, it } from 'vitest';
import { createResumeStore, fileFingerprint } from './resumeStore';

const PLAN = {
  imageId: '0198f0e0-0000-7000-8000-000000000001',
  uploadId: 'u-1',
  partSize: 33554432,
  partCount: 4,
};

function memory() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

const WEDDING = '0198f0e0-0000-7000-8000-0000000000a1';
const NEWBORN = '0198f0e0-0000-7000-8000-0000000000a2';

const file = (name = 'DSC_0001.NEF', size = 120_000_000, lastModified = 1) =>
  ({ name, size, lastModified }) as File;

describe('createResumeStore', () => {
  it('finds the plan of the same file picked again, and nothing for another file', () => {
    const store = createResumeStore(memory());
    store.remember(file(), WEDDING, PLAN);
    expect(store.find(file(), WEDDING)).toEqual(PLAN);
    expect(store.find(file('DSC_0001.NEF', 120_000_001), WEDDING)).toBeNull();
    expect(store.find(file('DSC_0001.NEF', 120_000_000, 2), WEDDING)).toBeNull();
  });

  it('forgets a plan once the upload is finished or cancelled', () => {
    const store = createResumeStore(memory());
    store.remember(file(), WEDDING, PLAN);
    store.forget(file());
    expect(store.find(file(), WEDDING)).toBeNull();
  });

  it('drops plans older than the worker keeps unfinished uploads', () => {
    let now = 0;
    const store = createResumeStore(memory(), () => now);
    store.remember(file(), WEDDING, PLAN);
    now = 21 * 60 * 60 * 1000;
    expect(store.find(file(), WEDDING)).toBeNull();
  });

  it('works without storage, and ignores damaged data', () => {
    expect(createResumeStore(null).find(file(), WEDDING)).toBeNull();
    const broken = memory();
    broken.setItem('shotroom.upload-plans.v2', '{not json');
    expect(createResumeStore(broken).find(file(), WEDDING)).toBeNull();
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    const store = createResumeStore(throwing);
    expect(() => store.remember(file(), WEDDING, PLAN)).not.toThrow();
    expect(store.find(file(), WEDDING)).toBeNull();
  });

  it('resumes a file only into the project it was being uploaded to', () => {
    const store = createResumeStore(memory());
    store.remember(file(), WEDDING, PLAN);
    expect(store.find(file(), NEWBORN)).toBeNull();
    expect(store.find(file(), WEDDING)).toEqual(PLAN);
  });

  it('tells files apart by name, size and date', () => {
    expect(fileFingerprint(file('a.jpg', 1, 1))).not.toBe(fileFingerprint(file('a.jpg', 1, 2)));
  });
});
