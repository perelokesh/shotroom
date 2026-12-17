import { describe, expect, it } from 'vitest';
import { isAllowedOrigin, parseEnv, studioSlugFromHost } from './index';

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
  SHARE_TOKEN_SECRET: 'another-test-secret-of-at-least-32-chars',
};

describe('parseEnv', () => {
  it('applies defaults and converts types', () => {
    const env = parseEnv(valid);
    expect(env.API_PORT).toBe(3000);
    expect(env.NODE_ENV).toBe('development');
    expect(env.S3_FORCE_PATH_STYLE).toBe(true);
    expect(env.PAYMENTS_ENABLED).toBe(false);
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

  it('requires a share link secret of at least 32 characters', () => {
    const { SHARE_TOKEN_SECRET: _removed, ...rest } = valid;
    expect(() => parseEnv(rest)).toThrow(/SHARE_TOKEN_SECRET/);
    expect(() => parseEnv({ ...valid, SHARE_TOKEN_SECRET: 'short' })).toThrow(/SHARE_TOKEN_SECRET/);
  });

  it('refuses one secret used for both logins and share links, without printing it', () => {
    const same = { ...valid, SHARE_TOKEN_SECRET: valid.BETTER_AUTH_SECRET };
    expect(() => parseEnv(same)).toThrow(/must be different from BETTER_AUTH_SECRET/);
    expect(() => parseEnv(same)).not.toThrow(new RegExp(valid.BETTER_AUTH_SECRET));
  });
});

describe('PAYMENTS_ENABLED', () => {
  it('reads true and false, and refuses anything else', () => {
    expect(parseEnv({ ...valid, PAYMENTS_ENABLED: 'true' }).PAYMENTS_ENABLED).toBe(true);
    expect(parseEnv({ ...valid, PAYMENTS_ENABLED: 'false' }).PAYMENTS_ENABLED).toBe(false);
    expect(() => parseEnv({ ...valid, PAYMENTS_ENABLED: 'yes' })).toThrow(/PAYMENTS_ENABLED/);
  });
});

describe('TRUST_PROXY', () => {
  const read = (TRUST_PROXY?: string, NODE_ENV?: string) =>
    parseEnv({ ...valid, TRUST_PROXY, NODE_ENV }).TRUST_PROXY;

  it('is on in production and off elsewhere unless set', () => {
    expect(read()).toBe(false);
    expect(read(undefined, 'test')).toBe(false);
    expect(read(undefined, 'production')).toBe(true);
    expect(read('', 'production')).toBe(true);
  });

  it('can be set either way in any environment', () => {
    expect(read('true')).toBe(true);
    expect(read('false', 'production')).toBe(false);
  });

  it('reads a list of addresses and ranges', () => {
    expect(read('10.0.0.1')).toEqual(['10.0.0.1']);
    expect(read('10.0.0.0/8, 2001:db8::/32')).toEqual(['10.0.0.0/8', '2001:db8::/32']);
  });

  it('refuses anything else', () => {
    for (const bad of [
      'yes',
      '1',
      'proxy.local',
      '10.0.0.0/33',
      '10.0.0.0/0',
      '10.0.0.1,',
      '10.0.0.0/8/8',
    ]) {
      expect(() => read(bad), bad).toThrow(/TRUST_PROXY/);
    }
  });
});

describe('WEB_ORIGIN', () => {
  it('is a list whose first entry is the main address', () => {
    expect(parseEnv(valid).WEB_ORIGIN).toEqual(['http://localhost:5173']);
    const both = 'https://shootroom.app, https://*.shootroom.app/';
    expect(parseEnv({ ...valid, WEB_ORIGIN: both }).WEB_ORIGIN).toEqual([
      'https://shootroom.app',
      'https://*.shootroom.app',
    ]);
  });

  it('refuses a wildcard first, paths, and things that are not origins', () => {
    for (const bad of [
      'https://*.shootroom.app',
      'https://shootroom.app/app',
      'shootroom.app',
      '',
    ]) {
      expect(() => parseEnv({ ...valid, WEB_ORIGIN: bad })).toThrow(/WEB_ORIGIN/);
    }
  });

  const origins = ['https://shootroom.app', 'https://*.shootroom.app', 'http://*.localhost:5173'];

  it('allows the listed origins and one studio label under a wildcard', () => {
    expect(isAllowedOrigin('https://shootroom.app', origins)).toBe(true);
    expect(isAllowedOrigin('https://rao-studio.shootroom.app', origins)).toBe(true);
    expect(isAllowedOrigin('http://rao.localhost:5173', origins)).toBe(true);
    expect(isAllowedOrigin('http://rao.shootroom.app', origins)).toBe(false);
    expect(isAllowedOrigin('https://a.b.shootroom.app', origins)).toBe(false);
    expect(isAllowedOrigin('https://evilshootroom.app', origins)).toBe(false);
    expect(isAllowedOrigin('https://shootroom.app.evil.test', origins)).toBe(false);
  });

  it('reads the studio slug from a host', () => {
    expect(studioSlugFromHost('rao-studio.shootroom.app', origins)).toBe('rao-studio');
    expect(studioSlugFromHost('Rao.LOCALHOST:5173', origins)).toBe('rao');
    expect(studioSlugFromHost('shootroom.app', origins)).toBeNull();
    expect(studioSlugFromHost('a.b.shootroom.app', origins)).toBeNull();
    expect(studioSlugFromHost('rao.localhost:3000', origins)).toBeNull();
    expect(studioSlugFromHost(undefined, origins)).toBeNull();
  });
});
