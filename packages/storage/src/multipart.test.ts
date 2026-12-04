import {
  HeadObjectCommand,
  type CompleteMultipartUploadCommand,
  type CreateMultipartUploadCommand,
  type ListPartsCommand,
  type PutBucketCorsCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { createStorageClient, createUploadStorage, ensureBucketCors } from './index';

/** A pretend S3 client that records every command and answers from a queue. */
function fakeClient(...answers: unknown[]) {
  const sent: unknown[] = [];
  const client = {
    send: async (command: unknown) => {
      sent.push(command);
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return answer ?? {};
    },
  } as unknown as S3Client;
  return { client, sent };
}

const signingClient = createStorageClient({
  endpoint: 'http://localhost:8333',
  region: 'us-east-1',
  accessKeyId: 'test-key',
  secretAccessKey: 'test-secret',
  forcePathStyle: true,
});

describe('createUploadStorage', () => {
  it('signs a temporary download address on the browser-facing endpoint', async () => {
    const { client } = fakeClient();
    const storage = createUploadStorage({ client, signingClient, bucket: 'b' });
    const url = new URL(await storage.signDownload('c/1/i/2/thumbnail.jpg'));
    expect(url.origin).toBe('http://localhost:8333');
    expect(url.pathname).toBe('/b/c/1/i/2/thumbnail.jpg');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('3600');
    expect(url.searchParams.get('X-Amz-Signature')).toBeTruthy();
  });

  it('creates an upload and returns its id', async () => {
    const { client, sent } = fakeClient({ UploadId: 'abc' });
    const storage = createUploadStorage({ client, signingClient, bucket: 'b' });
    expect(await storage.create('k/original.jpg', 'image/jpeg')).toBe('abc');
    const command = sent[0] as CreateMultipartUploadCommand;
    expect(command.input).toMatchObject({
      Bucket: 'b',
      Key: 'k/original.jpg',
      ContentType: 'image/jpeg',
    });
  });

  it('fails clearly when storage returns no upload id', async () => {
    const { client } = fakeClient({});
    const storage = createUploadStorage({ client, signingClient, bucket: 'b' });
    await expect(storage.create('k', 'x')).rejects.toThrow('upload id');
  });

  it('completes with the parts in order', async () => {
    const { client, sent } = fakeClient({});
    const storage = createUploadStorage({ client, signingClient, bucket: 'b' });
    await storage.complete('k', 'u', [
      { partNumber: 2, etag: '"b"' },
      { partNumber: 1, etag: '"a"' },
    ]);
    const command = sent[0] as CompleteMultipartUploadCommand;
    expect(command.input.MultipartUpload?.Parts).toEqual([
      { PartNumber: 1, ETag: '"a"' },
      { PartNumber: 2, ETag: '"b"' },
    ]);
  });

  it('reads every page of the part list', async () => {
    const { client, sent } = fakeClient(
      {
        Parts: [{ PartNumber: 1, ETag: '"a"', Size: 5 }],
        IsTruncated: true,
        NextPartNumberMarker: '1',
      },
      { Parts: [{ PartNumber: 2, ETag: '"b"', Size: 3 }], IsTruncated: false },
    );
    const storage = createUploadStorage({ client, signingClient, bucket: 'b' });
    expect(await storage.listParts('k', 'u')).toEqual([
      { partNumber: 1, etag: '"a"', size: 5 },
      { partNumber: 2, etag: '"b"', size: 3 },
    ]);
    expect((sent[1] as ListPartsCommand).input.PartNumberMarker).toBe('1');
  });

  it('reports the size of a stored file, or null when it is missing', async () => {
    const missing = Object.assign(new Error('nope'), { name: 'NotFound' });
    const { client, sent } = fakeClient({ ContentLength: 42 }, missing);
    const storage = createUploadStorage({ client, signingClient, bucket: 'b' });
    expect(await storage.size('k')).toBe(42);
    expect(await storage.size('k')).toBeNull();
    expect(sent[0]).toBeInstanceOf(HeadObjectCommand);
  });

  it('signs a part address without a checksum, so a browser can use it', async () => {
    const { client } = fakeClient();
    const storage = createUploadStorage({ client, signingClient, bucket: 'b' });
    const url = new URL(await storage.signPart('c/1/i/2/original.jpg', 'upload-1', 3));
    expect(url.origin).toBe('http://localhost:8333');
    expect(url.pathname).toBe('/b/c/1/i/2/original.jpg');
    expect(url.searchParams.get('partNumber')).toBe('3');
    expect(url.searchParams.get('uploadId')).toBe('upload-1');
    expect([...url.searchParams.keys()].some((name) => name.includes('checksum'))).toBe(false);
  });
});

describe('ensureBucketCors', () => {
  it('allows the web origin and exposes the ETag header', async () => {
    const { client, sent } = fakeClient({});
    await ensureBucketCors(client, 'b', ['http://localhost:5173']);
    const rule = (sent[0] as PutBucketCorsCommand).input.CORSConfiguration?.CORSRules?.[0];
    expect(rule?.AllowedOrigins).toEqual(['http://localhost:5173']);
    expect(rule?.ExposeHeaders).toContain('ETag');
    expect(rule?.AllowedMethods).toContain('PUT');
  });
});
