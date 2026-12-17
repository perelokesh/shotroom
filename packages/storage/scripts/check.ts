// Proves that the storage setup supports the whole upload path, the same way a browser uses it:
// start a multipart upload, send two parts to signed addresses, complete it, read it back.
import { createHash, randomBytes } from 'node:crypto';
import { DeleteObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { loadEnv } from '@shotroom/config';
import { createStorageClient, createUploadStorage } from '../src/index';

const env = loadEnv();
const base = {
  region: env.S3_REGION,
  accessKeyId: env.S3_ACCESS_KEY_ID,
  secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
};
const client = createStorageClient({ ...base, endpoint: env.S3_ENDPOINT });
const signingClient = createStorageClient({ ...base, endpoint: env.S3_PUBLIC_ENDPOINT });
const storage = createUploadStorage({ client, signingClient, bucket: env.S3_BUCKET });

const key = `healthcheck/${randomBytes(8).toString('hex')}.bin`;
// S3 needs every part except the last to be at least 5 MiB.
const part1 = randomBytes(5 * 1024 * 1024);
const part2 = randomBytes(1234);
const expected = createHash('sha256').update(part1).update(part2).digest('hex');

/** The Content-MD5 of a part, which storage checks against what arrives. */
function md5(body: Uint8Array): string {
  return createHash('md5').update(body).digest('base64');
}

let failed = false;
function step(ok: boolean, message: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

let uploadId: string | undefined;
try {
  uploadId = await storage.create(key, 'application/octet-stream');
  step(true, 'started a multipart upload');

  // Browsers ask for permission first. Check that storage answers for the web app's address.
  const firstUrl = await storage.signPart(key, uploadId, 1, md5(part1));
  const preflight = await fetch(firstUrl, {
    method: 'OPTIONS',
    headers: { Origin: env.WEB_ORIGIN[0], 'Access-Control-Request-Method': 'PUT' },
  });
  const allowed = preflight.headers.get('access-control-allow-origin');
  step(
    preflight.ok && allowed === env.WEB_ORIGIN[0],
    `storage allows uploads from ${env.WEB_ORIGIN[0]} (run "pnpm storage:setup" if not)`,
  );

  const etags: string[] = [];
  for (const [index, body] of [part1, part2].entries()) {
    const url = await storage.signPart(key, uploadId, index + 1, md5(body));
    const response = await fetch(url, {
      method: 'PUT',
      body,
      headers: { 'content-md5': md5(body) },
    });
    const etag = response.headers.get('etag');
    step(response.ok && etag !== null, `sent part ${index + 1} to its signed address`);
    etags.push(etag ?? '');
  }

  const listed = await storage.listParts(key, uploadId);
  step(listed.length === 2, 'storage lists both parts');

  await storage.complete(key, uploadId, [
    { partNumber: 1, etag: etags[0] ?? '' },
    { partNumber: 2, etag: etags[1] ?? '' },
  ]);
  uploadId = undefined;
  step(true, 'completed the upload');

  const size = await storage.size(key);
  step(size === part1.length + part2.length, `stored size is ${size} bytes`);

  const object = await client.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
  const hash = createHash('sha256');
  for await (const chunk of object.Body as AsyncIterable<Uint8Array>) hash.update(chunk);
  step(hash.digest('hex') === expected, 'the stored file is identical to what was sent (SHA-256)');
} catch (error) {
  step(false, `unexpected error: ${error instanceof Error ? error.message : String(error)}`);
} finally {
  if (uploadId) await storage.abort(key, uploadId).catch(() => {});
  await client.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: key })).catch(() => {});
  client.destroy();
  signingClient.destroy();
}

console.log(failed ? '\nStorage check FAILED.' : '\nStorage check passed.');
process.exitCode = failed ? 1 : 0;
