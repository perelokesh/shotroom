import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';

export * from './multipart';
export * from './objects';

export interface StorageConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

/** One S3 client for every environment: SeaweedFS locally, Cloudflare R2 when hosted. */
export function createStorageClient(config: StorageConfig): S3Client {
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    // Only add checksums when storage requires them. Without this, signed part addresses contain a
    // checksum of an empty body, and every browser upload is rejected with a checksum mismatch.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
}

/** Resolves when the bucket exists and the credentials work; throws otherwise. */
export async function assertBucketReachable(client: S3Client, bucket: string): Promise<void> {
  await client.send(new HeadBucketCommand({ Bucket: bucket }));
}

/**
 * Storage keys never change when a photo moves between albums.
 * Shape: c/{companyId}/i/{imageId}/{kind}.{ext}
 */
export function imageVersionKey(
  companyId: string,
  imageId: string,
  kind: 'original' | 'jpeg-copy' | 'web-copy' | 'preview' | 'grid' | 'thumbnail',
  extension: string,
): string {
  const ext = extension.replace(/^\./, '').toLowerCase();
  return `c/${companyId}/i/${imageId}/${kind}.${ext}`;
}
