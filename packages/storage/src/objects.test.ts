import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { afterEach, describe, expect, it } from 'vitest';
import { downloadToFile, putObject } from './objects';

function fakeClient(answer: unknown) {
  const sent: unknown[] = [];
  const client = {
    send: async (command: unknown) => {
      sent.push(command);
      return answer;
    },
  } as unknown as S3Client;
  return { client, sent };
}

let folder: string | undefined;
afterEach(async () => {
  if (folder) await rm(folder, { recursive: true, force: true });
  folder = undefined;
});

describe('downloadToFile', () => {
  it('writes the file and returns its size and SHA-256 in one pass', async () => {
    folder = await mkdtemp(join(tmpdir(), 'shootroom-test-'));
    const parts = [Buffer.from('first part, '), Buffer.from('second part')];
    const { client } = fakeClient({ Body: Readable.from(parts) });
    const path = join(folder, 'copy.bin');

    const result = await downloadToFile(client, 'b', 'k', path);

    const whole = Buffer.concat(parts);
    expect(result.bytes).toBe(whole.length);
    expect(result.sha256).toBe(createHash('sha256').update(whole).digest('hex'));
    expect(await readFile(path)).toEqual(whole);
  });

  it('fails clearly when storage sends no data', async () => {
    folder = await mkdtemp(join(tmpdir(), 'shootroom-test-'));
    const { client } = fakeClient({});
    await expect(downloadToFile(client, 'b', 'k', join(folder, 'x'))).rejects.toThrow('no data');
  });
});

describe('putObject', () => {
  it('stores the bytes with their content type', async () => {
    const { client, sent } = fakeClient({});
    await putObject(client, 'b', 'c/1/i/2/preview.jpg', Buffer.from('jpeg'), 'image/jpeg');
    expect((sent[0] as PutObjectCommand).input).toMatchObject({
      Bucket: 'b',
      Key: 'c/1/i/2/preview.jpg',
      ContentType: 'image/jpeg',
    });
  });
});
