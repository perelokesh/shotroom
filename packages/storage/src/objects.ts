import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';

export interface DownloadResult {
  /** How many bytes were written to the file. */
  bytes: number;
  /** SHA-256 of those bytes, in hex. */
  sha256: string;
}

/**
 * Copies one stored file to a file on this computer, and works out its SHA-256 on the way,
 * so a large original is read from storage only once and never held in memory.
 */
export async function downloadToFile(
  client: S3Client,
  bucket: string,
  key: string,
  path: string,
): Promise<DownloadResult> {
  const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!response.Body) throw new Error(`Storage returned no data for ${key}`);

  const hash = createHash('sha256');
  let bytes = 0;
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      hash.update(chunk);
      bytes += chunk.length;
      done(null, chunk);
    },
  });
  await pipeline(response.Body as Readable, meter, createWriteStream(path));
  return { bytes, sha256: hash.digest('hex') };
}

/** Stores a small file (a preview or a thumbnail) in one request. */
export async function putObject(
  client: S3Client,
  bucket: string,
  key: string,
  body: Buffer,
  contentType: string,
): Promise<void> {
  await client.send(
    new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
  );
}

/** Removes one stored file. Removing a file that is already gone is not an error. */
export async function deleteObject(client: S3Client, bucket: string, key: string): Promise<void> {
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}
