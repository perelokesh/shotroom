import { describe, expect, it } from 'vitest';
import { createStorageClient, imageVersionKey } from './index';

describe('imageVersionKey', () => {
  it('builds a stable key that does not depend on albums', () => {
    expect(imageVersionKey('co1', 'img9', 'original', '.CR3')).toBe('c/co1/i/img9/original.cr3');
  });
});

describe('createStorageClient', () => {
  it('uses the endpoint and path-style addressing from config', async () => {
    const client = createStorageClient({
      endpoint: 'http://localhost:8333',
      region: 'us-east-1',
      accessKeyId: 'k',
      secretAccessKey: 's',
      forcePathStyle: true,
    });
    expect(await client.config.forcePathStyle).toBe(true);
    client.destroy();
  });
});
