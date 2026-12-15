import { parseEnv } from '@shotroom/config';
import { describe, expect, it } from 'vitest';
import { createShareTokens } from './share-tokens';

const ID = '0198f0e0-1234-7abc-8def-000000000001';
const tokens = createShareTokens('a-secret-of-at-least-thirty-two-characters!!');

describe('share tokens', () => {
  it('turns an id into a 43-character address part and back', () => {
    const token = tokens.tokenFor(ID);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokens.idFromToken(token)).toBe(ID);
  });

  it('always gives the same token for the same link, so the studio can copy it again', () => {
    expect(tokens.tokenFor(ID)).toBe(tokens.tokenFor(ID));
  });

  it('refuses a token with any one character changed', () => {
    const token = tokens.tokenFor(ID);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    for (let position = 0; position < token.length; position++) {
      for (const replacement of alphabet) {
        if (replacement === token[position]) continue;
        const changed = token.slice(0, position) + replacement + token.slice(position + 1);
        expect(tokens.idFromToken(changed)).toBeNull();
      }
    }
  });

  it('refuses a token made with another secret', () => {
    const other = createShareTokens('another-secret-of-at-least-thirty-two-chars');
    expect(tokens.idFromToken(other.tokenFor(ID))).toBeNull();
  });

  it('works with SHARE_TOKEN_SECRET and refuses tokens made with BETTER_AUTH_SECRET', () => {
    const env = parseEnv({
      WEB_ORIGIN: 'http://localhost:5173',
      DATABASE_URL: 'postgresql://u:p@localhost:5433/db',
      S3_ENDPOINT: 'http://localhost:8333',
      S3_PUBLIC_ENDPOINT: 'http://localhost:8333',
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'key',
      S3_SECRET_ACCESS_KEY: 'secret',
      S3_BUCKET: 'bucket-dev',
      BETTER_AUTH_SECRET: 'the-login-secret-of-at-least-32-characters',
      SHARE_TOKEN_SECRET: 'the-share-secret-of-at-least-32-characters',
    });
    const current = createShareTokens(env.SHARE_TOKEN_SECRET);
    const old = createShareTokens(env.BETTER_AUTH_SECRET);
    expect(current.idFromToken(current.tokenFor(ID))).toBe(ID);
    expect(current.idFromToken(old.tokenFor(ID))).toBeNull();
  });

  it('refuses anything that is not a token', () => {
    for (const bad of ['', 'abc', ID, '../../etc/passwd', 'x'.repeat(43), 'é'.repeat(43)]) {
      expect(tokens.idFromToken(bad)).toBeNull();
    }
  });
});
