import { isReservedSlug } from '@shotroom/shared';
import { slugify, type AccountDeps, type StudioRecord } from './accounts';

/**
 * Login and studios for tests, without a database or Better Auth.
 * A request counts as signed in when it carries a header `x-test-user: <name>`.
 *   alice and bob each own a studio (studio-alice, studio-bob). dave is a member (not the owner)
 *   of Alice's studio. carol has no studio yet.
 */
export function fakeAccounts() {
  const record = (id: string, name: string, slug: string, role: StudioRecord['role']) => ({
    id,
    name,
    role,
    slug,
    displayName: name,
    logoKey: null,
    accentColor: null,
    memberId: `member-${slug}-${role.toLowerCase()}`,
  });
  const studios = new Map<string, StudioRecord>([
    ['alice', record('studio-alice', "Alice's studio", 'alice-studio', 'OWNER')],
    ['bob', record('studio-bob', "Bob's studio", 'bob-studio', 'OWNER')],
    ['dave', record('studio-alice', "Alice's studio", 'alice-studio', 'MEMBER')],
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
      create: async (userId, name, slug) => {
        if (studios.has(userId)) return 'has-studio';
        const chosen = slug ?? slugify(name);
        if ([...studios.values()].some((studio) => studio.slug === chosen)) return 'slug-taken';
        if (!slug && isReservedSlug(chosen))
          throw new Error('the repo must not pick a reserved slug');
        const studio = record(`studio-${userId}`, name, chosen, 'OWNER');
        studios.set(userId, studio);
        return studio;
      },
    },
  };
  return { accounts, authRequests };
}
