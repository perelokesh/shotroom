import { readinessSchema } from '@shotroom/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, redactShareTokens, redactUrl } from './app';

const env = { NODE_ENV: 'test' as const, WEB_ORIGIN: ['http://localhost:5173'] as [string] };
const ok = async () => {};
const fail = (message: string) => async () => {
  throw new Error(message);
};

let app: ReturnType<typeof buildApp>;
afterEach(async () => {
  await app.close();
});

describe('GET /health', () => {
  it('answers ok without touching dependencies', async () => {
    app = buildApp({ env, checkDatabase: fail('db down'), checkStorage: fail('s3 down') });
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });
});

describe('GET /health/ready', () => {
  it('returns 200 when database and storage are reachable', async () => {
    app = buildApp({ env, checkDatabase: ok, checkStorage: ok });
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(200);
    expect(readinessSchema.parse(response.json()).status).toBe('ok');
  });

  it('returns 503 and names the failing check', async () => {
    app = buildApp({ env, checkDatabase: fail('connection refused'), checkStorage: ok });
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(503);
    const body = readinessSchema.parse(response.json());
    expect(body.status).toBe('degraded');
    expect(body.checks.database).toEqual({ ok: false, error: 'connection refused' });
    expect(body.checks.storage.ok).toBe(true);
  });
});

describe('readiness in production', () => {
  it('says which check failed but not why', async () => {
    app = buildApp({
      env: { ...env, NODE_ENV: 'production' },
      checkDatabase: fail('connect ECONNREFUSED 10.0.0.5:5432'),
      checkStorage: ok,
    });
    const response = await app.inject({ method: 'GET', url: '/health/ready' });
    expect(response.statusCode).toBe(503);
    expect(response.json().checks.database).toEqual({ ok: false });
  });
});

describe('errors', () => {
  it('answers an unexpected failure with a plain sentence, never the details', async () => {
    app = buildApp({ env, checkDatabase: ok, checkStorage: ok });
    app.get('/boom', async () => {
      throw new Error('relation "Image" does not exist at 10.0.0.5');
    });
    const response = await app.inject({ method: 'GET', url: '/boom' });
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ error: 'Something went wrong on our side. Try again.' });
  });

  it('answers a body that is not JSON with 400 and a plain sentence', async () => {
    app = buildApp({ env, checkDatabase: ok, checkStorage: ok });
    app.post('/echo', async (request) => request.body);
    const response = await app.inject({
      method: 'POST',
      url: '/echo',
      headers: { 'content-type': 'application/json' },
      payload: '{not json',
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'That request could not be read.' });
  });

  it('answers an unknown address with 404', async () => {
    app = buildApp({ env, checkDatabase: ok, checkStorage: ok });
    const response = await app.inject({ method: 'GET', url: '/nope' });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: 'Not found.' });
  });
});

describe('requests from another site', () => {
  async function post(origin?: string) {
    const origins = ['http://localhost:5173', 'http://*.localhost:5173'] as [string, string];
    app = buildApp({ env: { ...env, WEB_ORIGIN: origins }, checkDatabase: ok, checkStorage: ok });
    app.post('/change', async () => ({ done: true }));
    return app.inject({
      method: 'POST',
      url: '/change',
      headers: origin ? { origin } : {},
      payload: {},
    });
  }

  it('refuses a change sent from another site', async () => {
    const response = await post('https://evil.example');
    expect(response.statusCode).toBe(403);
  });

  it('accepts a change from the web app, and from a script with no Origin', async () => {
    expect((await post('http://localhost:5173')).statusCode).toBe(200);
    await app.close();
    expect((await post()).statusCode).toBe(200);
  });

  it("accepts a studio's own address, and nothing that only looks like one", async () => {
    expect((await post('http://alice-studio.localhost:5173')).statusCode).toBe(200);
    for (const origin of [
      'http://a.b.localhost:5173', // two labels deep
      'http://alice-studio.localhost:5174', // another port
      'https://alice-studio.localhost:5173', // another scheme
      'http://alice-studio.localhost:5173.evil.example',
      'http://evil-localhost:5173',
    ]) {
      await app.close();
      expect((await post(origin)).statusCode).toBe(403);
    }
  });

  it("answers CORS for a studio's address with that address, never a wildcard", async () => {
    await post();
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/change',
      headers: {
        origin: 'http://alice-studio.localhost:5173',
        'access-control-request-method': 'POST',
      },
    });
    expect(response.headers['access-control-allow-origin']).toBe(
      'http://alice-studio.localhost:5173',
    );
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });
});

describe('redactShareTokens', () => {
  it('keeps gallery addresses out of the logs', () => {
    expect(redactShareTokens('/public/shares/AaJI6-nidgC_YRGhMFq1RzalrYtFGOdg-XPvihXTzO4')).toBe(
      '/public/shares/[token]',
    );
    expect(redactShareTokens('/public/shares/abc/photos/1/download?quality=ORIGINAL')).toBe(
      '/public/shares/[token]/photos/1/download?quality=ORIGINAL',
    );
    expect(redactShareTokens('/public/g/alice-studio/shares/AaJI6-nidgC_YRGhMFq1RzalrYtFG')).toBe(
      '/public/g/alice-studio/shares/[token]',
    );
    expect(redactShareTokens('/images')).toBe('/images');
  });
});

describe('redactUrl', () => {
  it('keeps password reset tokens out of the logs', () => {
    expect(redactUrl('/auth/reset-password/s3cret?callbackURL=%2Freset-password')).toBe(
      '/auth/reset-password/[token]?[redacted]',
    );
    expect(redactUrl('/auth/reset-password/s3cret')).toBe('/auth/reset-password/[token]');
  });

  it('keeps email confirmation tokens out of the logs', () => {
    expect(redactUrl('/auth/verify-email?token=s3cret&callbackURL=%2F')).toBe(
      '/auth/verify-email?[redacted]',
    );
    expect(redactUrl('/auth/verify-email?callbackURL=%2F&token=s3cret')).not.toContain('s3cret');
  });

  it('still redacts gallery addresses and leaves other addresses readable', () => {
    expect(redactUrl('/public/shares/abc/photos/1')).toBe('/public/shares/[token]/photos/1');
    expect(redactUrl('/auth/sign-in/email')).toBe('/auth/sign-in/email');
    expect(redactUrl('/auth/reset-password')).toBe('/auth/reset-password');
    expect(redactUrl('/images?tag=ceremony')).toBe('/images?tag=ceremony');
  });
});
