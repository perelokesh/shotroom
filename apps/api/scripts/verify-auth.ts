// Checks login and privacy against the running API (pnpm dev) and the real database:
// nobody can reach photos without logging in, and one studio can never see another studio's uploads.
// Each run leaves a few throwaway test users and studios in your local database.
import { loadEnv } from '@shotroom/config';
import { makeProject, signUp, signUpWithStudio } from './signed-in-client';

const env = loadEnv();
const api = `http://localhost:${env.API_PORT}`;
const origin = env.WEB_ORIGIN[0];
let failed = false;

function check(ok: boolean, message: string) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${message}`);
  if (!ok) failed = true;
}

async function status(response: Response): Promise<number> {
  await response.arrayBuffer();
  return response.status;
}

const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });
const json = { 'content-type': 'application/json' };

try {
  // 1. Not signed in
  for (const path of ['/me', '/images']) {
    check(
      (await status(await fetch(`${api}${path}`))) === 401,
      `${path} refuses a visitor who is not signed in (401)`,
    );
  }
  const anonymousUpload = await fetch(`${api}/uploads`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ filename: 'a.jpg', bytes: 10 }),
  });
  check(
    (await status(anonymousUpload)) === 401,
    'starting an upload without logging in is refused (401)',
  );

  // 2. A new user has no studio yet
  const ana = await signUp(api, origin, 'ana');
  const me = (await (await ana.call('/me')).json()) as { studio: unknown };
  check(me.studio === null, 'a new user is signed in and has no studio yet');
  check(
    (await status(await ana.call('/images'))) === 403,
    'a user without a studio cannot list photos (403)',
  );

  // 3. Studio creation
  const created = await ana.call('/studio', post({ name: 'Ana Studio' }));
  check((await status(created)) === 201, 'ana creates her studio (201)');
  check(
    (await status(await ana.call('/studio', post({ name: 'Second' })))) === 409,
    'a second studio is refused (409)',
  );
  const both = await Promise.all([
    signUp(api, origin, 'race').then((c) =>
      Promise.all([
        c.call('/studio', post({ name: 'Race A' })),
        c.call('/studio', post({ name: 'Race B' })),
      ]),
    ),
  ]);
  const raceCodes = (await Promise.all(both[0].map(status))).sort();
  check(
    raceCodes.join() === '201,409',
    `two studio requests at the same moment create only one (${raceCodes.join(' and ')})`,
  );

  // 4. Two studios cannot see each other
  const ben = await signUpWithStudio(api, origin, 'ben');
  const anasProject = await makeProject(ana);
  const start = await ana.call(
    '/uploads',
    post({ projectId: anasProject, filename: 'ana-private.jpg', bytes: 1000 }),
  );
  const plan = (await start.json()) as { imageId: string };
  check(start.status === 200 && typeof plan.imageId === 'string', 'ana starts an upload');
  const id = plan.imageId;
  check(
    (await status(await ben.call(`/uploads/${id}/parts`))) === 404,
    "ben cannot list the parts of ana's upload (404)",
  );
  check(
    (await status(await ben.call(`/uploads/${id}/parts/1/url`))) === 404,
    "ben cannot get a signed address for ana's upload (404)",
  );
  check(
    (await status(
      await ben.call(`/uploads/${id}/complete`, post({ parts: [{ partNumber: 1, etag: '"x"' }] })),
    )) === 404,
    "ben cannot complete ana's upload (404)",
  );
  check(
    (await status(await ben.call(`/uploads/${id}`, { method: 'DELETE' }))) === 404,
    "ben cannot cancel ana's upload (404)",
  );
  const bensList = (await (await ben.call('/images')).json()) as { items: { id: string }[] };
  check(
    !bensList.items.some((item) => item.id === id),
    "ana's photo does not appear in ben's list",
  );
  const anasList = (await (await ana.call('/images')).json()) as { items: { id: string }[] };
  check(
    anasList.items.some((item) => item.id === id),
    'ana sees her own photo in her list',
  );
  check(
    (await status(await ana.call(`/uploads/${id}`, { method: 'DELETE' }))) === 204,
    'ana cancels her own upload (204)',
  );

  // 5. Login rules
  const wrong = await fetch(`${api}/auth/sign-in/email`, {
    method: 'POST',
    headers: { ...json, origin },
    body: JSON.stringify({ email: ana.email, password: 'definitely-not-the-password' }),
  });
  check((await status(wrong)) === 401, 'a wrong password is refused (401)');
  const foreign = await fetch(`${api}/auth/sign-in/email`, {
    method: 'POST',
    headers: { ...json, origin: 'http://evil.example' },
    body: JSON.stringify({ email: ana.email, password: 'definitely-not-the-password' }),
  });
  check((await status(foreign)) === 403, 'a login attempt from another website is refused (403)');
  const weak = await fetch(`${api}/auth/sign-up/email`, {
    method: 'POST',
    headers: { ...json, origin },
    body: JSON.stringify({
      name: 'W',
      email: `weak-${Date.now()}@example.test`,
      password: 'short',
    }),
  });
  check((await status(weak)) === 400, 'a password shorter than 10 characters is refused (400)');

  // 6. Sign out
  check((await status(await ana.call('/auth/sign-out', post({})))) === 200, 'ana signs out');
  check(
    (await status(await ana.call('/me'))) === 401,
    'after signing out, her old cookie no longer works (401)',
  );
} catch (error) {
  check(false, `unexpected error: ${error instanceof Error ? error.message : String(error)}`);
}

console.log(failed ? '\nAuth verification FAILED.' : '\nAuth verification passed.');
process.exitCode = failed ? 1 : 0;
