import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  PutBucketCorsCommand,
  PutBucketLifecycleConfigurationCommand,
  UploadPartCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/** One finished part of a multipart upload. */
export interface PartInfo {
  partNumber: number;
  etag: string;
  size: number;
}

/**
 * Everything the API needs to let a browser upload a big file straight to storage.
 * The API never touches the file itself: it only creates the upload, signs the part addresses and completes it.
 */
export interface UploadStorage {
  /** Starts a multipart upload and returns the provider's upload id. */
  create(key: string, contentType: string): Promise<string>;
  /**
   * A temporary address the browser sends one part to. The part's MD5 is signed into it: the browser
   * must send it as Content-MD5, and storage refuses the part (BadDigest) when the bytes that
   * arrive do not match, so a part damaged on the way is never stored.
   */
  signPart(key: string, uploadId: string, partNumber: number, md5: string): Promise<string>;
  /** The parts already stored, so an interrupted upload can continue. */
  listParts(key: string, uploadId: string): Promise<PartInfo[]>;
  /** Joins the parts into the final file. */
  complete(
    key: string,
    uploadId: string,
    parts: ReadonlyArray<{ partNumber: number; etag: string }>,
  ): Promise<void>;
  /** Throws the unfinished upload away and frees its space. */
  abort(key: string, uploadId: string): Promise<void>;
  /** Size of the stored file in bytes, or null when it does not exist. */
  size(key: string): Promise<number | null>;
  /**
   * A temporary address the browser PUTs one small file to (a studio logo). The type and the exact
   * size are signed into it: storage refuses a different type or a file of another length.
   */
  signPut(key: string, contentType: string, bytes: number): Promise<string>;
  /**
   * A temporary address the browser can show or download a stored file from. With `saveAs`, the
   * browser saves the file under that name instead of showing it.
   */
  signDownload(key: string, options?: { saveAs?: string }): Promise<string>;
}

export interface UploadStorageOptions {
  /** Talks to storage from the server (the internal address). */
  client: S3Client;
  /** Only used to sign addresses, so it must use the address the browser can reach. */
  signingClient: S3Client;
  bucket: string;
  /** How long a signed part address works, in seconds. */
  signedUrlSeconds?: number;
}

export function createUploadStorage(options: UploadStorageOptions): UploadStorage {
  const { client, signingClient, bucket } = options;
  const expiresIn = options.signedUrlSeconds ?? 60 * 60;

  return {
    async create(key, contentType) {
      const result = await client.send(
        new CreateMultipartUploadCommand({ Bucket: bucket, Key: key, ContentType: contentType }),
      );
      if (!result.UploadId) throw new Error('Storage did not return an upload id');
      return result.UploadId;
    },

    signPart(key, uploadId, partNumber, md5) {
      return getSignedUrl(
        signingClient,
        new UploadPartCommand({
          Bucket: bucket,
          Key: key,
          UploadId: uploadId,
          PartNumber: partNumber,
          ContentMD5: md5,
        }),
        { expiresIn, signableHeaders: new Set(['content-md5']) },
      );
    },

    async listParts(key, uploadId) {
      const parts: PartInfo[] = [];
      let marker: string | undefined;
      for (;;) {
        const page = await client.send(
          new ListPartsCommand({
            Bucket: bucket,
            Key: key,
            UploadId: uploadId,
            PartNumberMarker: marker,
          }),
        );
        for (const part of page.Parts ?? []) {
          if (part.PartNumber !== undefined && part.ETag !== undefined) {
            parts.push({ partNumber: part.PartNumber, etag: part.ETag, size: part.Size ?? 0 });
          }
        }
        if (!page.IsTruncated || page.NextPartNumberMarker === undefined) break;
        marker = page.NextPartNumberMarker;
      }
      return parts;
    },

    async complete(key, uploadId, parts) {
      const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);
      await client.send(
        new CompleteMultipartUploadCommand({
          Bucket: bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: {
            Parts: ordered.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })),
          },
        }),
      );
    },

    async abort(key, uploadId) {
      await client.send(
        new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId }),
      );
    },

    signDownload(key, downloadOptions) {
      const saveAs = downloadOptions?.saveAs;
      return getSignedUrl(
        signingClient,
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          ...(saveAs ? { ResponseContentDisposition: attachment(saveAs) } : {}),
        }),
        { expiresIn },
      );
    },

    signPut(key, contentType, bytes) {
      return getSignedUrl(
        signingClient,
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          ContentType: contentType,
          ContentLength: bytes,
        }),
        { expiresIn: 15 * 60, signableHeaders: new Set(['content-type', 'content-length']) },
      );
    },

    async size(key) {
      try {
        const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return head.ContentLength ?? null;
      } catch (error) {
        if (error instanceof Error && (error.name === 'NotFound' || error.name === 'NoSuchKey')) {
          return null;
        }
        throw error;
      }
    },
  };
}

/**
 * Lets the browser upload straight to the bucket from the web app's address.
 * Browsers refuse to send files to another address unless the bucket allows it (CORS).
 * `ETag` must be exposed: the browser reads it from every part's response to complete the upload.
 */
export async function ensureBucketCors(
  client: S3Client,
  bucket: string,
  allowedOrigins: string[],
): Promise<void> {
  await client.send(
    new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: allowedOrigins,
            AllowedMethods: ['PUT', 'GET', 'HEAD'],
            AllowedHeaders: ['*'],
            ExposeHeaders: ['ETag'],
            MaxAgeSeconds: 3000,
          },
        ],
      },
    }),
  );
}

/** Unfinished uploads older than this are thrown away by storage itself. */
export const ABORT_UNFINISHED_UPLOADS_AFTER_DAYS = 2;

/**
 * The safety net under the worker's own clean-up: storage throws away the parts of any upload nobody
 * finished within a couple of days, even when the worker could not.
 * This call replaces every lifecycle rule of the bucket, so new rules belong in this list too.
 */
export async function ensureBucketLifecycle(client: S3Client, bucket: string): Promise<void> {
  await client.send(
    new PutBucketLifecycleConfigurationCommand({
      Bucket: bucket,
      LifecycleConfiguration: {
        Rules: [
          {
            ID: 'abort-unfinished-uploads',
            Status: 'Enabled',
            Filter: { Prefix: '' },
            AbortIncompleteMultipartUpload: {
              DaysAfterInitiation: ABORT_UNFINISHED_UPLOADS_AFTER_DAYS,
            },
          },
        ],
      },
    }),
  );
}

/**
 * A Content-Disposition header that saves the file under its name. The plain `filename` is an ASCII
 * stand-in for old browsers; `filename*` carries the real name, accents and all.
 */
export function attachment(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}
