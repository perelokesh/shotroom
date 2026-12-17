import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import type { ProfileRow, StudioProfileDeps } from './studio-profile';
import { fakeAccounts } from './test-doubles';

const env = { NODE_ENV: 'test' as const, WEB_ORIGIN: ['http://localhost:5173'] as [string] };
const ok = async () => {};

let app: ReturnType<typeof buildApp>;
afterEach(async () => {
  await app.close();
});

const row = (slug: string, displayName: string): ProfileRow => ({
  slug,
  displayName,
  tagline: null,
  accentColor: null,
  suggestedAccent: null,
  logoKey: null,
  logoUploadKey: null,
  contactEmail: null,
  contactPhone: null,
  website: null,
});

function setup() {
  const profiles = new Map<string, ProfileRow>([
    ['studio-alice', row('alice-studio', "Alice's studio")],
    ['studio-bob', row('bob-studio', "Bob's studio")],
  ]);
  const queued: string[] = [];
  const sizes = new Map<string, number>();
  const profile: StudioProfileDeps = {
    repo: {
      get: async (companyId) => profiles.get(companyId) ?? null,
      update: async (companyId, { removeLogo, ...change }) => {
        const current = profiles.get(companyId);
        if (!current) return null;
        Object.assign(current, change, removeLogo ? { logoKey: null, logoUploadKey: null } : {});
        return current;
      },
      setLogoUpload: async (companyId, key) => {
        profiles.get(companyId)!.logoUploadKey = key;
      },
      findBySlug: async (slug) => [...profiles.values()].find((p) => p.slug === slug) ?? null,
    },
    storage: {
      signDownload: async (key) => `http://storage.test/${key}`,
      signPut: async (key, type, bytes) =>
        `http://storage.test/put/${key}?type=${type}&bytes=${bytes}`,
      size: async (key) => sizes.get(key) ?? null,
    },
    jobs: {
      processLogo: async (companyId, key) => {
        queued.push(`${companyId} ${key}`);
      },
    },
  };
  app = buildApp({
    env,
    checkDatabase: ok,
    checkStorage: ok,
    accounts: fakeAccounts().accounts,
    profile,
  });
  return { profiles, queued, sizes };
}

const as = (user: string | null) => (user ? { 'x-test-user': user } : {});
const patch = (payload: object, user = 'alice') =>
  app.inject({ method: 'PATCH', url: '/studio/profile', headers: as(user), payload });

describe('GET /studio/profile', () => {
  it("shows any member their own studio's profile, and no one else's", async () => {
    setup();
    const member = await app.inject({ method: 'GET', url: '/studio/profile', headers: as('dave') });
    expect(member.statusCode).toBe(200);
    expect(member.json().profile).toMatchObject({
      slug: 'alice-studio',
      displayName: "Alice's studio",
      logoUrl: null,
      logoProcessing: false,
    });
    const bob = await app.inject({ method: 'GET', url: '/studio/profile', headers: as('bob') });
    expect(bob.json().profile.slug).toBe('bob-studio');
    expect((await app.inject({ method: 'GET', url: '/studio/profile' })).statusCode).toBe(401);
    const noStudio = await app.inject({
      method: 'GET',
      url: '/studio/profile',
      headers: as('carol'),
    });
    expect(noStudio.statusCode).toBe(403);
  });
});

describe('PATCH /studio/profile', () => {
  it('lets the owner change the name, tagline, accent and contact details', async () => {
    const { profiles } = setup();
    const response = await patch({
      displayName: '  Rao Studio  ',
      tagline: 'Weddings across Karnataka',
      accentColor: '#1f4e79',
      contactEmail: 'Hello@Rao.Studio',
      website: 'https://rao.studio',
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().profile).toMatchObject({
      displayName: 'Rao Studio',
      tagline: 'Weddings across Karnataka',
      accentColor: '#1F4E79',
      contactEmail: 'hello@rao.studio',
    });
    // Bob's studio is untouched.
    expect(profiles.get('studio-bob')!.displayName).toBe("Bob's studio");
  });

  it('is for the owner only: a member gets 403', async () => {
    const { profiles } = setup();
    const response = await patch({ displayName: 'Taken over' }, 'dave');
    expect(response.statusCode).toBe(403);
    expect(profiles.get('studio-alice')!.displayName).toBe("Alice's studio");
  });

  it('refuses an accent too light for white text, with the ratio', async () => {
    const { profiles } = setup();
    const response = await patch({ accentColor: '#F5C518' });
    expect(response.statusCode).toBe(400);
    const body = response.json();
    expect(body.ratio).toBe(1.63);
    expect(body.ratio).toBeLessThan(4.5);
    expect(body.error).toMatch(/1\.63:1.*at least 4\.5:1/);
    expect(profiles.get('studio-alice')!.accentColor).toBeNull();
  });

  it('takes a colour right at the limit, and refuses one just under it', async () => {
    setup();
    // #767676 is the lightest grey with 4.5:1 on white; #777777 is just under.
    expect((await patch({ accentColor: '#767676' })).statusCode).toBe(200);
    const under = await patch({ accentColor: '#777777' });
    expect(under.statusCode).toBe(400);
    expect(under.json().ratio).toBe(4.47);
  });

  it('refuses a colour that is not #rrggbb, and an empty change', async () => {
    setup();
    for (const accentColor of ['red', '#fff', '1F4E79', '#1F4E7G']) {
      expect((await patch({ accentColor })).statusCode).toBe(400);
    }
    expect((await patch({})).statusCode).toBe(400);
  });

  it('clears the accent with null, and optional text with an empty string', async () => {
    const { profiles } = setup();
    await patch({ accentColor: '#1F4E79', tagline: 'x' });
    expect((await patch({ accentColor: null, tagline: '' })).statusCode).toBe(200);
    expect(profiles.get('studio-alice')).toMatchObject({ accentColor: null, tagline: null });
  });
});

describe('the accent suggested from the logo', () => {
  it("is shown apart from the owner's own choice, and kept when they choose one", async () => {
    const { profiles } = setup();
    Object.assign(profiles.get('studio-alice')!, {
      logoKey: 'brand/studio-alice/logo-1.webp',
      suggestedAccent: '#8A6A00',
    });
    const before = await app.inject({
      method: 'GET',
      url: '/studio/profile',
      headers: as('alice'),
    });
    expect(before.json().profile).toMatchObject({ accentColor: null, suggestedAccent: '#8A6A00' });

    // Choosing an accent keeps the suggestion for later.
    await patch({ accentColor: '#1F4E79' });
    const chosen = await app.inject({
      method: 'GET',
      url: '/studio/profile',
      headers: as('alice'),
    });
    expect(chosen.json().profile).toMatchObject({
      accentColor: '#1F4E79',
      suggestedAccent: '#8A6A00',
    });
  });

  it('is what clients see while the owner has not picked one', async () => {
    const { effectiveAccent } = await import('./studio-profile');
    expect(effectiveAccent({ accentColor: null, suggestedAccent: '#8A6A00' })).toBe('#8A6A00');
    expect(effectiveAccent({ accentColor: '#1F4E79', suggestedAccent: '#8A6A00' })).toBe('#1F4E79');
    expect(effectiveAccent({ accentColor: null, suggestedAccent: null })).toBeNull();
  });
});

describe('the logo', () => {
  it("gives the owner an upload address under the studio's brand folder", async () => {
    setup();
    const response = await app.inject({
      method: 'POST',
      url: '/studio/logo',
      headers: as('alice'),
      payload: { contentType: 'image/png', bytes: 50_000 },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().key).toMatch(/^brand\/studio-alice\/upload-[0-9a-f-]+\.png$/);
    expect(response.json().url).toContain('bytes=50000');
  });

  it('refuses another type, a file over 2 MB, and a member', async () => {
    setup();
    const ask = (payload: object, user = 'alice') =>
      app.inject({ method: 'POST', url: '/studio/logo', headers: as(user), payload });
    expect((await ask({ contentType: 'image/gif', bytes: 1000 })).statusCode).toBe(400);
    expect((await ask({ contentType: 'image/png', bytes: 2 * 1024 * 1024 + 1 })).statusCode).toBe(
      400,
    );
    expect((await ask({ contentType: 'image/png', bytes: 1000 }, 'dave')).statusCode).toBe(403);
  });

  it('queues the resize with the studio, and only for its own upload', async () => {
    const { queued, sizes, profiles } = setup();
    const mine = 'brand/studio-alice/upload-1.png';
    const theirs = 'brand/studio-bob/upload-1.png';
    sizes.set(mine, 40_000).set(theirs, 40_000);
    const finish = (key: string) =>
      app.inject({
        method: 'POST',
        url: '/studio/logo/finish',
        headers: as('alice'),
        payload: { key },
      });
    expect((await finish(theirs)).statusCode).toBe(400);
    expect((await finish('brand/studio-alice/../studio-bob/upload-1.png')).statusCode).toBe(400);
    expect((await finish('brand/studio-alice/upload-missing.png')).statusCode).toBe(400);
    const done = await finish(mine);
    expect(done.statusCode).toBe(202);
    expect(done.json().profile.logoProcessing).toBe(true);
    expect(queued).toEqual([`studio-alice ${mine}`]);
    expect(profiles.get('studio-bob')!.logoUploadKey).toBeNull();
  });
});
