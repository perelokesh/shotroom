import { describe, expect, it } from 'vitest';
import { parseEnv } from './index';

const valid = {
  WEB_ORIGIN: 'http://localhost:5173',
  DATABASE_URL: 'postgresql://u:p@localhost:5433/db',
  S3_ENDPOINT: 'http://localhost:8333',
  S3_PUBLIC_ENDPOINT: 'http://localhost:8333',
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
  S3_BUCKET: 'bucket-dev',
  BETTER_AUTH_SECRET: 'a-test-secret-that-is-at-least-32-chars',
};

describe('parseEnv', () => {
  it('applies defaults and converts types', () => {
    const env = parseEnv(valid);
    expect(env.API_PORT).toBe(3000);
    expect(env.NODE_ENV).toBe('development');
    expect(env.S3_FORCE_PATH_STYLE).toBe(true);
  });

  it('reads the port as a number', () => {
    expect(parseEnv({ ...valid, API_PORT: '4100' }).API_PORT).toBe(4100);
  });

  it('names the bad variable when validation fails', () => {
    expect(() => parseEnv({ ...valid, DATABASE_URL: 'mysql://x' })).toThrow(/DATABASE_URL/);
  });

  it('fails when a required variable is missing', () => {
    const { S3_BUCKET: _removed, ...rest } = valid;
    expect(() => parseEnv(rest)).toThrow(/S3_BUCKET/);
  });

  it('rejects a login secret that is too short', () => {
    expect(() => parseEnv({ ...valid, BETTER_AUTH_SECRET: 'short' })).toThrow(/BETTER_AUTH_SECRET/);
  });
});
