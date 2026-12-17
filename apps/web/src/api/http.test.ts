import { describe, expect, it } from 'vitest';
import { moveImagesResponseSchema } from '@shotroom/shared';
import { RequestError, SessionEndedError, request, requestJson } from './http';

function answer(status: number, body: unknown = null) {
  const seen: { url: string; init: RequestInit | undefined }[] = [];
  const fetchApi: typeof fetch = async (input, init) => {
    seen.push({ url: String(input), init });
    return Response.json(body, { status });
  };
  return { fetchApi, seen };
}

describe('request', () => {
  it('calls /api, sends JSON and reads the answer with its schema', async () => {
    const { fetchApi, seen } = answer(200, { moved: 3 });
    const result = await requestJson(moveImagesResponseSchema, '/images/move', {
      method: 'POST',
      body: { imageIds: ['a'] },
      fetchApi,
    });
    expect(result).toEqual({ moved: 3 });
    expect(seen[0]?.url).toBe('/api/images/move');
    expect(seen[0]?.init?.body).toBe('{"imageIds":["a"]}');
    expect(seen[0]?.init?.headers).toEqual({ 'content-type': 'application/json' });
  });

  it('says the login ended on a 401, except in a gallery', async () => {
    await expect(request('/tags', { fetchApi: answer(401).fetchApi })).rejects.toBeInstanceOf(
      SessionEndedError,
    );
    await expect(
      request('/public/shares/x', { fetchApi: answer(401, { error: 'Closed.' }).fetchApi }),
    ).rejects.toThrow('Closed.');
  });

  it("gives the server's sentence and status, or the fallback", async () => {
    const refused = request('/uploads', {
      fetchApi: answer(409, { error: 'Already finished.' }).fetchApi,
    });
    await expect(refused).rejects.toBeInstanceOf(RequestError);
    await expect(refused).rejects.toMatchObject({ status: 409, message: 'Already finished.' });
    await expect(
      request('/tags', { fetchApi: answer(500).fetchApi, fallback: 'Could not load tags.' }),
    ).rejects.toThrow('Could not load tags.');
  });
});
