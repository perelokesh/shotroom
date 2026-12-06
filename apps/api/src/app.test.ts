import { readinessSchema } from '@shotroom/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, redactShareTokens } from './app';

const env = { NODE_ENV: 'test' as const, WEB_ORIGIN: 'http://localhost:5173' };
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
    app = buildApp({ env, checkDatabase: ok, checkStorage: ok });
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
});

describe('redactShareTokens', () => {
  it('keeps gallery addresses out of the logs', () => {
    expect(redactShareTokens('/public/shares/AaJI6-nidgC_YRGhMFq1RzalrYtFGOdg-XPvihXTzO4')).toBe(
      '/public/shares/[token]',
    );
    expect(redactShareTokens('/public/shares/abc/photos/1/download?quality=ORIGINAL')).toBe(
      '/public/shares/[token]/photos/1/download?quality=ORIGINAL',
    );
    expect(redactShareTokens('/images')).toBe('/images');
  });
});
