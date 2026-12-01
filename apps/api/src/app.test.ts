import { readinessSchema } from '@shotroom/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';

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
