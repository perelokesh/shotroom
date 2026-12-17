import { describe, expect, it } from 'vitest';
import { defaultProject, lastUploadProject, rememberUploadProject } from './projectChoice';

const newest = { id: 'p3', isImported: false };
const imported = { id: 'p2', isImported: true };
const older = { id: 'p1', isImported: false };

describe('defaultProject', () => {
  it("starts on the page's own project", () => {
    expect(
      defaultProject([newest, imported, older], { pageProjectId: 'p1', lastUsedId: 'p3' }),
    ).toBe('p1');
  });

  it('then on the project uploaded to last, if it still exists', () => {
    expect(defaultProject([newest, older], { lastUsedId: 'p1' })).toBe('p1');
    expect(defaultProject([newest, older], { lastUsedId: 'gone' })).toBe('p3');
  });

  it('then on the most recent project, not "Imported photos"', () => {
    expect(defaultProject([imported, older])).toBe('p1');
    expect(defaultProject([imported])).toBe('p2');
  });

  it('has nothing to offer when the studio has no project', () => {
    expect(defaultProject([])).toBeNull();
  });
});

describe('the last project', () => {
  it('is remembered in the browser, and survives storage that refuses', () => {
    const items = new Map<string, string>();
    const storage = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
    };
    rememberUploadProject('p1', storage);
    expect(lastUploadProject(storage)).toBe('p1');
    const refusing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(() => rememberUploadProject('p1', refusing)).not.toThrow();
    expect(lastUploadProject(refusing)).toBeNull();
  });
});
