// Creates the local demo account: an owner and their studio, made through the real sign-up, so the
// studio has a member who can sign in. Safe to run many times.
//   pnpm db:seed        (the API must be running: pnpm dev)
// These credentials exist only on a developer's computer. Never use them anywhere else.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEnv } from '@shotroom/config';
import type { ImageListResponse } from '@shotroom/shared';
import sharp from 'sharp';
import { createTestPhotoMaker } from './make-test-photos';
import { makeProject, type Client } from './signed-in-client';
import { uploadSmallFile } from './upload-small';

export const DEMO_EMAIL = 'demo@example.test';
export const DEMO_PASSWORD = 'shotroom-demo-password';
const DEMO_STUDIO = 'Demo Studio';

const env = loadEnv();
const api = `http://localhost:${env.API_PORT}`;
const origin = env.WEB_ORIGIN[0];
const json = { 'content-type': 'application/json', origin };

function cookieOf(response: Response) {
  return response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ');
}

let response = await fetch(`${api}/auth/sign-in/email`, {
  method: 'POST',
  headers: json,
  body: JSON.stringify({ email: DEMO_EMAIL, password: DEMO_PASSWORD }),
});
if (!response.ok) {
  response = await fetch(`${api}/auth/sign-up/email`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 'Demo owner', email: DEMO_EMAIL, password: DEMO_PASSWORD }),
  });
  if (!response.ok) {
    throw new Error(
      `Could not create the demo account: ${response.status} ${await response.text()}`,
    );
  }
}
const cookie = cookieOf(response);
const studio = await fetch(`${api}/studio`, {
  method: 'POST',
  headers: { ...json, cookie },
  body: JSON.stringify({ name: DEMO_STUDIO }),
});
if (studio.status !== 201 && studio.status !== 409) {
  throw new Error(`Could not create the demo studio: ${studio.status} ${await studio.text()}`);
}
const client: Client = {
  email: DEMO_EMAIL,
  call: (path, init = {}) => {
    const headers = new Headers(init.headers);
    headers.set('cookie', cookie);
    headers.set('origin', origin);
    if (init.body !== undefined) headers.set('content-type', 'application/json');
    return fetch(`${api}${path}`, { ...init, headers });
  },
};

// Sample photos, so the library has something to show: soft colour fields in landscape, portrait and
// square shapes, and one RAW file with no preview inside (it shows as needing attention).
const library = (await (await client.call('/images')).json()) as ImageListResponse;
if (library.counts.all === 0) {
  const folder = await mkdtemp(join(tmpdir(), 'shotroom-seed-'));
  const projectId = await makeProject(client, 'Sample photos');
  const maker = createTestPhotoMaker();
  const shapes = [
    [3000, 2000],
    [2000, 3000],
    [2400, 2400],
  ] as const;
  const colours = ['#c9a27e', '#7d9a8c', '#b5786b', '#6f8299', '#d1b98f', '#8c7a9b'];
  try {
    for (let index = 0; index < 18; index++) {
      const [width, height] = shapes[index % shapes.length]!;
      const from = colours[index % colours.length]!;
      const to = colours[(index * 5 + 2) % colours.length]!;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
        <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/>
        </linearGradient></defs>
        <rect width="100%" height="100%" fill="url(#g)"/>
        <circle cx="${width * 0.62}" cy="${height * 0.4}" r="${Math.min(width, height) * 0.18}" fill="#fff" fill-opacity="0.18"/>
      </svg>`;
      const path = join(folder, `DSC_${String(1001 + index).padStart(4, '0')}.jpg`);
      await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toFile(path);
      await uploadSmallFile(client, path, projectId);
    }
    const raw = join(folder, 'DSC_0999.dng');
    await maker.rawWithoutPreview(raw);
    await uploadSmallFile(client, raw, projectId);
    console.log('Added 19 sample photos. The worker prepares their previews in a few seconds.');
  } finally {
    await maker.close();
    await rm(folder, { recursive: true, force: true });
  }
}

console.log(`Demo account ready. Sign in at ${origin} with ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
