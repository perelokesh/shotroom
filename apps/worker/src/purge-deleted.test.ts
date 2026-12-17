import { describe, expect, it } from 'vitest';
import { purgeDeletedPhotos, type ExpiredPhoto } from './purge-deleted';

const NOW = new Date('2026-12-06T12:00:00Z');

function setup(expired: ExpiredPhoto[], failingKey?: string) {
  const steps: string[] = [];
  const asked: Date[] = [];
  const deps = {
    now: () => NOW,
    repo: {
      listExpired: async ({ deletedBefore }: { deletedBefore: Date; limit: number }) => {
        asked.push(deletedBefore);
        return expired;
      },
      remove: async ({ imageId }: { companyId: string; imageId: string }) => {
        steps.push(`remove ${imageId}`);
        return true;
      },
    },
    deleteFile: async (key: string) => {
      if (key === failingKey) throw new Error('storage down');
      steps.push(`file ${key}`);
    },
    log: { error: (message: string) => steps.push(`log ${message}`) },
  };
  return { deps, steps, asked };
}

describe('purgeDeletedPhotos', () => {
  it('removes the files, then the rows, of photos deleted more than 30 days ago', async () => {
    const { deps, steps, asked } = setup([
      { companyId: 'co', imageId: 'a', storageKeys: ['a/original.cr3', 'a/preview.jpg'] },
    ]);
    expect(await purgeDeletedPhotos(deps)).toBe(1);
    expect(steps).toEqual(['file a/original.cr3', 'file a/preview.jpg', 'remove a']);
    expect(asked[0]?.toISOString()).toBe('2026-11-06T12:00:00.000Z');
  });

  it('keeps the rows when a file cannot be removed, and goes on with the next photo', async () => {
    const { deps, steps } = setup(
      [
        { companyId: 'co', imageId: 'a', storageKeys: ['a/original.jpg'] },
        { companyId: 'co', imageId: 'b', storageKeys: ['b/original.jpg'] },
      ],
      'a/original.jpg',
    );
    expect(await purgeDeletedPhotos(deps)).toBe(1);
    expect(steps).toEqual([
      'log could not remove a deleted photo',
      'file b/original.jpg',
      'remove b',
    ]);
  });
});
