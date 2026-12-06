import type { Studio } from '@shotroom/shared';
import type { AccountDeps } from './accounts';

/**
 * Login and studios for tests, without a database or Better Auth.
 * A request counts as signed in when it carries a header `x-test-user: <name>`.
 *   alice and bob each own a studio (studio-alice, studio-bob). dave is a member (not the owner)
 *   of Alice's studio. carol has no studio yet.
 */
export function fakeAccounts() {
  const studios = new Map<string, Studio>([
    ['alice', { id: 'studio-alice', name: "Alice's studio", role: 'OWNER' }],
    ['bob', { id: 'studio-bob', name: "Bob's studio", role: 'OWNER' }],
    ['dave', { id: 'studio-alice', name: "Alice's studio", role: 'MEMBER' }],
  ]);
  const authRequests: Request[] = [];
  const accounts: AccountDeps = {
    auth: {
      handler: async (request) => {
        authRequests.push(request);
        return new Response('{"ok":true}', {
          status: 200,
          headers: [
            ['content-type', 'application/json'],
            ['set-cookie', 'a=1; Path=/; HttpOnly'],
            ['set-cookie', 'b=2; Path=/; HttpOnly'],
          ],
        });
      },
      getSession: async (headers) => {
        const user = headers.get('x-test-user');
        return user ? { userId: user, name: user, email: `${user}@example.test` } : null;
      },
    },
    studios: {
      findForUser: async (userId) => studios.get(userId) ?? null,
      create: async (userId, name) => {
        if (studios.has(userId)) return null;
        const studio: Studio = { id: `studio-${userId}`, name, role: 'OWNER' };
        studios.set(userId, studio);
        return studio;
      },
    },
  };
  return { accounts, authRequests };
}
