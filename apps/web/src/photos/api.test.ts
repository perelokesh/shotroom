import { describe, expect, it } from 'vitest';
import { deletePhotos, SessionEndedError } from './api';

function fakeFetch(answer: (ids: string[]) => Response) {
  const calls: string[][] = [];
  const fetchApi = (async (_url: string, init?: RequestInit) => {
    const ids = (JSON.parse(String(init?.body)) as { imageIds: string[] }).imageIds;
    calls.push(ids);
    return answer(ids);
  }) as typeof fetch;
  return { fetchApi, calls };
}

const ids = (count: number) =>
  Array.from(
    { length: count },
    (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
  );

describe('deletePhotos', () => {
  it('sends large selections in steps of 500 and adds up the answers', async () => {
    const { fetchApi, calls } = fakeFetch((chunk) => Response.json({ deleted: chunk.length }));
    expect(await deletePhotos(ids(1200), fetchApi)).toBe(1200);
    expect(calls.map((chunk) => chunk.length)).toEqual([500, 500, 200]);
  });

  it('says when the login has ended', async () => {
    const { fetchApi } = fakeFetch(() => new Response(null, { status: 401 }));
    await expect(deletePhotos(ids(1), fetchApi)).rejects.toBeInstanceOf(SessionEndedError);
  });

  it('fails with a readable message on any other error', async () => {
    const { fetchApi } = fakeFetch(() => new Response(null, { status: 500 }));
    await expect(deletePhotos(ids(1), fetchApi)).rejects.toThrow('could not be deleted');
  });
});
