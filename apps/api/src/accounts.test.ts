import { afterEach, describe, expect, it } from 'vitest';
import { slugCandidates, slugify } from './accounts';
import { buildApp } from './app';
import { fakeAccounts } from './test-doubles';

const env = { NODE_ENV: 'test' as const, WEB_ORIGIN: ['http://localhost:5173'] as [string] };
const ok = async () => {};

let app: ReturnType<typeof buildApp>;
afterEach(async () => {
  await app.close();
});

function setup() {
  const { accounts, authRequests } = fakeAccounts();
  app = buildApp({ env, checkDatabase: ok, checkStorage: ok, accounts });
  return { authRequests };
}

const as = (user: string | null) => (user ? { 'x-test-user': user } : {});

describe('GET /me', () => {
  it('answers 401 when nobody is signed in', async () => {
    setup();
    const response = await app.inject({ method: 'GET', url: '/me' });
    expect(response.statusCode).toBe(401);
  });

  it('returns the user and their studio', async () => {
    setup();
    const response = await app.inject({ method: 'GET', url: '/me', headers: as('alice') });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      user: { id: 'alice', name: 'alice', email: 'alice@example.test' },
      studio: {
        id: 'studio-alice',
        name: "Alice's studio",
        role: 'OWNER',
        slug: 'alice-studio',
        displayName: "Alice's studio",
        logoUrl: null,
        accentColor: null,
      },
    });
  });

  it('returns studio null until one is created', async () => {
    setup();
    const response = await app.inject({ method: 'GET', url: '/me', headers: as('carol') });
    expect(response.json().studio).toBeNull();
  });
});

describe('POST /studio', () => {
  it('creates a studio for a signed-in user who has none', async () => {
    setup();
    const response = await app.inject({
      method: 'POST',
      url: '/studio',
      headers: as('carol'),
      payload: { name: '  Carol Clicks  ' },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().studio).toMatchObject({ name: 'Carol Clicks', role: 'OWNER' });
  });

  it('refuses a second studio, a bad name, and people who are not signed in', async () => {
    setup();
    const second = await app.inject({
      method: 'POST',
      url: '/studio',
      headers: as('alice'),
      payload: { name: 'Another' },
    });
    expect(second.statusCode).toBe(409);
    const bad = await app.inject({
      method: 'POST',
      url: '/studio',
      headers: as('carol'),
      payload: { name: 'x' },
    });
    expect(bad.statusCode).toBe(400);
    const anonymous = await app.inject({
      method: 'POST',
      url: '/studio',
      payload: { name: 'Nobody Studio' },
    });
    expect(anonymous.statusCode).toBe(401);
  });
});

describe('the studio address', () => {
  const create = (payload: object, user = 'carol') =>
    app.inject({ method: 'POST', url: '/studio', headers: as(user), payload });

  it('takes the address the person asks for', async () => {
    setup();
    const response = await create({ name: 'Carol Clicks', slug: 'carol-clicks' });
    expect(response.statusCode).toBe(201);
    expect(response.json().studio.slug).toBe('carol-clicks');
  });

  it.each(['admin', 'www', 'api', 'app', 'blog', 'shootroom', 'Support'])(
    'refuses the reserved address "%s"',
    async (slug) => {
      setup();
      const response = await create({ name: 'Carol Clicks', slug });
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toMatch(/reserved/);
      // Nothing was made: the same person can try again.
      expect((await create({ name: 'Carol Clicks', slug: 'carol-clicks' })).statusCode).toBe(201);
    },
  );

  it('refuses a taken address, and one that is not a single host label', async () => {
    setup();
    expect((await create({ name: 'Carol', slug: 'alice-studio' })).statusCode).toBe(409);
    for (const slug of [
      'ab',
      'carol clicks',
      '-carol',
      'carol--clicks',
      'carol.clicks',
      'x'.repeat(41),
    ]) {
      expect((await create({ name: 'Carol', slug })).statusCode).toBe(400);
    }
  });

  it('makes one from the name, never a reserved one', () => {
    expect(slugCandidates('Rao Studio')[0]).toBe('rao-studio');
    for (const name of ['Admin', 'Studio', 'WWW', 'ab']) {
      const candidates = slugCandidates(name);
      expect(candidates).toHaveLength(1);
      expect(candidates[0]).toMatch(/^[a-z0-9-]+-[0-9a-f]{6}$/);
    }
  });
});

describe('/auth/*', () => {
  it('hands the request to the login system with the /api prefix restored and keeps every cookie', async () => {
    const { authRequests } = setup();
    const response = await app.inject({
      method: 'POST',
      url: '/auth/sign-in/email',
      headers: { origin: 'http://localhost:5173' },
      payload: { email: 'a@example.test', password: 'a-long-password' },
    });
    expect(response.statusCode).toBe(200);
    expect(new URL(authRequests[0]!.url).pathname).toBe('/api/auth/sign-in/email');
    expect(await authRequests[0]!.json()).toEqual({
      email: 'a@example.test',
      password: 'a-long-password',
    });
    expect(response.headers['set-cookie']).toEqual([
      'a=1; Path=/; HttpOnly',
      'b=2; Path=/; HttpOnly',
    ]);
  });
});

describe('slugify', () => {
  it('makes a short, safe address-like name', () => {
    expect(slugify('Rao & Sons Photography')).toBe('rao-sons-photography');
    expect(slugify('  ---  ')).toBe('studio');
    expect(slugify('Café Lumière')).toBe('cafe-lumiere');
    expect(slugify('a'.repeat(100)).length).toBeLessThanOrEqual(40);
  });
});
