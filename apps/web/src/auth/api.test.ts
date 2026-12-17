import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMe, signIn, signUp } from './api';

function respond(status: number, body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status }))),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('login messages', () => {
  it('explains a wrong password without saying which half was wrong', async () => {
    respond(401, { code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid email or password' });
    await expect(signIn({ email: 'a@b.test', password: 'x' })).rejects.toThrow(
      'The email or password is not correct.',
    );
  });

  it('points a person with an existing account to sign in', async () => {
    respond(422, { code: 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' });
    await expect(
      signUp({ name: 'A', email: 'a@b.test', password: 'long-enough-pw' }),
    ).rejects.toThrow('Sign in instead');
  });

  it('asks to wait after too many attempts', async () => {
    respond(429, {});
    await expect(signIn({ email: 'a@b.test', password: 'x' })).rejects.toThrow('Too many attempts');
  });

  it('falls back to a plain sentence for unknown errors', async () => {
    respond(500, 'not json');
    await expect(signIn({ email: 'a@b.test', password: 'x' })).rejects.toThrow(
      'Something went wrong',
    );
  });
});

describe('getMe', () => {
  it('returns null when nobody is signed in', async () => {
    respond(401, { error: 'Sign in to continue.' });
    await expect(getMe()).resolves.toBeNull();
  });

  it('returns the person and studio', async () => {
    const me = {
      user: { id: 'u1', name: 'Ana', email: 'ana@example.test' },
      studio: {
        id: 's1',
        name: 'Ana Studio',
        role: 'OWNER',
        slug: 'ana-studio',
        displayName: 'Ana Studio',
        logoUrl: null,
        accentColor: null,
      },
    };
    respond(200, me);
    await expect(getMe()).resolves.toEqual(me);
  });
});
