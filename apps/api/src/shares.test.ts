import { randomUUID } from 'node:crypto';
import type { DownloadQuality } from '@shotroom/shared';
import type { UploadStorage } from '@shotroom/storage';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { defaultDownloadPolicy, type DownloadPolicy } from './download-policy';
import type { JobQueue } from './jobs';
import { PUBLIC_REQUESTS_PER_MINUTE, copyFilename } from './share-routes';
import { createShareTokens } from './share-tokens';
import type { DownloadSource, ShareRepo, ShareRow } from './shares';
import { fakeAccounts } from './test-doubles';

const env = {
  NODE_ENV: 'test' as const,
  // The main address, and each studio's own address under it.
  WEB_ORIGIN: ['http://localhost:5173', 'http://*.localhost:5173'] as [string, string],
};
/** Each fake studio's address: alice-studio.localhost:5173 and /g/alice-studio. */
const SLUGS: Record<string, string> = {
  'studio-alice': 'alice-studio',
  'studio-bob': 'bob-studio',
};
const ok = async () => {};
const tokens = createShareTokens('a-secret-of-at-least-thirty-two-characters!!');
const START = new Date('2026-12-05T10:00:00Z');

/** Projects of the test studios. alice has two. */
const PROJECTS = [
  { id: '0198f0e0-1234-7abc-8def-0000000000a1', name: 'Priya & Arjun', companyId: 'studio-alice' },
  { id: '0198f0e0-1234-7abc-8def-0000000000a2', name: 'Newborn', companyId: 'studio-alice' },
  { id: '0198f0e0-1234-7abc-8def-0000000000b1', name: 'Bob wedding', companyId: 'studio-bob' },
] as const;
const [WEDDING, NEWBORN, BOBS] = PROJECTS;
const projectOf = (companyId: string) => (companyId === 'studio-bob' ? BOBS : WEDDING);

interface Photo {
  id: string;
  companyId: string;
  projectId: string;
  filename: string;
  deleted: boolean;
  status: 'UPLOADING' | 'UPLOADED' | 'FAILED';
  hasPreview: boolean;
  /** False for a photo processed before grid images existed. */
  hasGrid?: boolean;
  copies: DownloadSource['copies'];
}

/**
 * The rules of the real repo, kept in memory: only the link's own, visible photos. `database` is the
 * database's clock, apart from the API's own, so tests can tell which one decides.
 */
function memoryShares(photos: Photo[], database: { now: Date }) {
  const links = new Map<string, ShareRow & { companyId: string; imageIds: string[] }>();
  const likes = new Set<string>();
  const people = new Map<string, { name: string; email: string | null }>();
  const downloaded: { shareLinkId: string; imageId: string; visitorId: string | null }[] = [];
  const usable = (photo: Photo | undefined, companyId: string): photo is Photo =>
    !!photo && photo.companyId === companyId && !photo.deleted && photo.status === 'UPLOADED';
  const byId = (id: string) => photos.find((photo) => photo.id === id);
  const source = (photo: Photo): DownloadSource => ({
    companyId: photo.companyId,
    imageId: photo.id,
    filename: photo.filename,
    originalKey: `orig/${photo.id}`,
    canMakeCopies: photo.hasPreview,
    copies: photo.copies,
  });
  // Like the tenant guard: a client's queries load the link by its id and its studio together.
  const scoped = ({ companyId, shareLinkId }: { companyId: string; shareLinkId: string }) => {
    const link = links.get(shareLinkId);
    return link && link.companyId === companyId ? link : undefined;
  };
  const projectFor = (companyId: string, projectId: string) =>
    PROJECTS.find((project) => project.id === projectId && project.companyId === companyId);
  const repo: ShareRepo = {
    create: async ({ companyId, projectId, name, imageIds, expiresAt, downloads }) => {
      const project = projectFor(companyId, projectId);
      if (!project) return { kind: 'missing-project' };
      const wanted = [...new Set(imageIds)];
      const outside = wanted.find((id) => {
        const found = byId(id);
        return !found || found.companyId !== companyId || found.projectId !== projectId;
      });
      if (outside) return { kind: 'outside-project', imageId: outside };
      const ids = wanted.filter((id) => usable(byId(id), companyId));
      if (ids.length === 0) return { kind: 'nothing-shareable' };
      const row = {
        id: randomUUID(),
        companyId,
        name,
        project: { id: project.id, name: project.name },
        imageIds: ids,
        photoCount: ids.length,
        likeCount: 0,
        downloadCount: 0,
        downloads,
        createdAt: START,
        expiresAt,
        revokedAt: null,
      };
      links.set(row.id, row);
      return { kind: 'created', row };
    },
    list: async (companyId) =>
      [...links.values()]
        .filter((link) => link.companyId === companyId)
        .map((link) => ({
          ...link,
          likeCount: [...likes].filter((like) => like.startsWith(`${link.id}/`)).length,
          downloadCount: downloaded.filter((d) => d.shareLinkId === link.id).length,
        })),
    revoke: async (companyId, id) => {
      const link = links.get(id);
      if (!link || link.companyId !== companyId || link.revokedAt) return false;
      link.revokedAt = START;
      return true;
    },
    update: async ({ companyId, shareLinkId, projectId, expiresInDays, downloads }) => {
      const link = links.get(shareLinkId);
      if (!link || link.companyId !== companyId || link.revokedAt) return { kind: 'missing' };
      if (projectId !== link.project.id) {
        const project = projectFor(companyId, projectId);
        if (!project) return { kind: 'missing-project' };
        const outside = link.imageIds.find((id) => byId(id)?.projectId !== projectId);
        if (outside) return { kind: 'outside-project', imageId: outside };
        link.project = { id: project.id, name: project.name };
      }
      if (downloads !== undefined) link.downloads = downloads;
      if (expiresInDays !== undefined) {
        link.expiresAt =
          expiresInDays === null
            ? null
            : new Date(database.now.getTime() + expiresInDays * 24 * 60 * 60 * 1000);
      }
      return { kind: 'updated', row: link };
    },
    findLink: async (id) => {
      const link = links.get(id);
      return link
        ? { ...link, studioSlug: SLUGS[link.companyId] ?? 'unknown', checkedAt: database.now }
        : null;
    },
    setLike: async (open, { imageId, visitorId, liked }) => {
      const { shareLinkId } = open;
      const link = scoped(open);
      if (!link || !link.imageIds.includes(imageId) || !usable(byId(imageId), link.companyId)) {
        return false;
      }
      const key = `${shareLinkId}/${imageId}/${visitorId}`;
      if (liked) likes.add(key);
      else likes.delete(key);
      return true;
    },
    gallery: async (open, visitorId) => {
      const id = open.shareLinkId;
      const link = scoped(open);
      if (!link) return null;
      return {
        name: link.name,
        studioName: `${link.companyId} name`,
        studio: {
          slug: SLUGS[link.companyId] ?? 'unknown',
          displayName: `${link.companyId} name`,
          tagline: 'Weddings across Karnataka',
          accentColor: '#1F4E79',
          logoKey: `brand/${link.companyId}/logo.webp`,
        },
        expiresAt: link.expiresAt,
        revokedAt: link.revokedAt,
        downloads: link.downloads,
        photos: link.imageIds
          .map(byId)
          .filter((photo) => usable(photo, link.companyId) && photo.hasPreview)
          .map((photo) => ({
            id: photo!.id,
            filename: photo!.filename,
            width: 6000,
            height: 4000,
            thumbnailKey: `thumb/${photo!.id}`,
            previewKey: `preview/${photo!.id}`,
            gridKey: photo!.hasGrid === false ? null : `grid/${photo!.id}`,
            thumbnailWidth: 480,
            previewWidth: 2048,
            gridWidth: photo!.hasGrid === false ? null : 1080,
            liked: likes.has(`${id}/${photo!.id}/${visitorId}`),
          })),
        visitorName: (visitorId && people.get(visitorId)?.name) || null,
      };
    },
    findSharedImage: async (open, imageId) => {
      const link = scoped(open);
      const photo = byId(imageId);
      if (!link || !link.imageIds.includes(imageId) || !usable(photo, link.companyId)) return null;
      return source(photo);
    },
    findStudioImage: async (companyId, imageId) => {
      const photo = byId(imageId);
      return usable(photo, companyId) ? source(photo) : null;
    },
    identify: async (_open, { visitorId, name, email }) => {
      people.set(visitorId, { name, email: email ?? null });
    },
    recordDownload: async ({ shareLinkId }, { imageId, visitorId }) => {
      downloaded.push({ shareLinkId, imageId, visitorId });
    },
    activity: async (companyId, shareLinkId) => {
      const link = links.get(shareLinkId);
      if (!link || link.companyId !== companyId) return null;
      const visitors = new Set([
        ...[...likes]
          .filter((key) => key.startsWith(`${shareLinkId}/`))
          .map((key) => key.split('/')[2]!),
        ...downloaded.filter((d) => d.shareLinkId === shareLinkId).map((d) => d.visitorId ?? ''),
      ]);
      return [...visitors].map((visitorId) => ({
        name: people.get(visitorId)?.name ?? null,
        email: people.get(visitorId)?.email ?? null,
        likedPhotos: [...likes]
          .filter((key) => key.startsWith(`${shareLinkId}/`) && key.endsWith(`/${visitorId}`))
          .map((key) => ({ id: key.split('/')[1]!, filename: byId(key.split('/')[1]!)!.filename })),
        downloads: downloaded.filter(
          (d) => d.shareLinkId === shareLinkId && d.visitorId === visitorId,
        ).length,
        lastActiveAt: START,
      }));
    },
    clients: async () =>
      [...people].map(([visitorId, person]) => ({
        id: visitorId,
        ...person,
        phone: null,
        projects: [],
        links: [],
        likes: [...likes].filter((key) => key.endsWith(`/${visitorId}`)).length,
        downloads: downloaded.filter((d) => d.visitorId === visitorId).length,
        firstSeenAt: START,
      })),
  };
  return { repo, links };
}

function photo(changes: Partial<Photo> = {}): Photo {
  const companyId = changes.companyId ?? 'studio-alice';
  return {
    id: randomUUID(),
    companyId,
    projectId: projectOf(companyId).id,
    filename: 'IMG_0412.CR3',
    deleted: false,
    status: 'UPLOADED',
    hasPreview: true,
    copies: {},
    ...changes,
  };
}

let app: ReturnType<typeof buildApp>;
afterEach(async () => {
  await app.close();
});

function setup(
  photos: Photo[],
  options: {
    jobs?: Partial<JobQueue>;
    trustProxy?: boolean | string[];
    downloadPolicy?: DownloadPolicy;
  } = {},
) {
  const clock = { now: START };
  const database = { now: START };
  const { repo, links } = memoryShares(photos, database);
  const copies: string[] = [];
  const signed: string[] = [];
  const storage = {
    signDownload: async (key: string, options?: { saveAs?: string }) => {
      signed.push(key);
      return `http://storage.test/${key}${options?.saveAs ? `?as=${options.saveAs}` : ''}`;
    },
  } as UploadStorage;
  const jobs: JobQueue = {
    processImage: async () => {},
    makeCopy: async (_companyId, imageId, kind) => {
      copies.push(`${kind} ${imageId}`);
    },
    processLogo: async () => {},
    ...options.jobs,
  };
  app = buildApp({
    env: { ...env, TRUST_PROXY: options.trustProxy },
    checkDatabase: ok,
    checkStorage: ok,
    accounts: fakeAccounts().accounts,
    shares: {
      repo,
      tokens,
      storage,
      jobs,
      now: () => clock.now,
      profiles: {
        findBySlug: async (slug) => {
          const companyId = Object.keys(SLUGS).find((id) => SLUGS[id] === slug);
          return companyId
            ? {
                slug,
                displayName: `${companyId} name`,
                tagline: null,
                accentColor: null,
                suggestedAccent: null,
                logoKey: null,
                logoUploadKey: null,
                contactEmail: null,
                contactPhone: null,
                website: null,
              }
            : null;
        },
      },
      downloadPolicy:
        options.downloadPolicy ??
        defaultDownloadPolicy({ NODE_ENV: 'test', PAYMENTS_ENABLED: false }),
    },
  });
  return { links, copies, clock, database, signed };
}

function send(
  options: { method: 'GET' | 'POST' | 'PATCH'; url: string; payload?: object },
  user: string | null = 'alice',
) {
  return app.inject({ ...options, headers: user ? { 'x-test-user': user } : {} });
}

async function share(
  imageIds: string[],
  extra: { expiresInDays?: number | null; downloads?: DownloadQuality[]; projectId?: string } = {},
  user = 'alice',
) {
  const response = await send(
    {
      method: 'POST',
      url: '/shares',
      payload: {
        projectId: extra.projectId ?? projectOf(`studio-${user}`).id,
        name: 'Priya & Arjun, wedding',
        imageIds,
        expiresInDays: extra.expiresInDays === undefined ? 30 : extra.expiresInDays,
        downloads: extra.downloads ?? ['ORIGINAL', 'JPEG_COPY', 'WEB_COPY'],
      },
    },
    user,
  );
  return { response, share: response.json().share as { id: string; token: string } };
}

describe('POST /shares', () => {
  it('makes a link with the studio photos, an address token and an expiry', async () => {
    const a = photo();
    const b = photo();
    setup([a, b]);
    const { response, share: made } = await share([a.id, b.id]);
    expect(response.statusCode).toBe(201);
    expect(response.json().share).toMatchObject({
      name: 'Priya & Arjun, wedding',
      project: { id: WEDDING.id, name: 'Priya & Arjun' },
      photoCount: 2,
      state: 'ACTIVE',
      expiresAt: '2027-01-04T10:00:00.000Z',
      revokedAt: null,
    });
    expect(tokens.idFromToken(made.token)).toBe(made.id);
  });

  it("leaves out the project's deleted photos and unfinished uploads", async () => {
    const mine = photo();
    const deleted = photo({ deleted: true });
    const uploading = photo({ status: 'UPLOADING' });
    setup([mine, deleted, uploading]);
    const { response } = await share([mine.id, deleted.id, uploading.id]);
    expect(response.json().share.photoCount).toBe(1);
  });

  it("refuses another project's photo with 422, naming the first one", async () => {
    const mine = photo();
    const newborn = photo({ projectId: NEWBORN.id });
    const others = photo({ companyId: 'studio-bob' });
    const { links } = setup([mine, newborn, others]);
    const { response } = await share([mine.id, newborn.id, others.id]);
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ imageId: newborn.id });
    expect(response.json().error).toContain(newborn.id);
    const theirs = await share([others.id]);
    expect(theirs.response.statusCode).toBe(422);
    expect(theirs.response.json().imageId).toBe(others.id);
    expect(links.size).toBe(0);
  });

  it("needs a project of the studio: none is 400, another studio's is 404", async () => {
    const mine = photo();
    setup([mine]);
    const none = await send({
      method: 'POST',
      url: '/shares',
      payload: { name: 'x', imageIds: [mine.id], expiresInDays: 30, downloads: [] },
    });
    expect(none.statusCode).toBe(400);
    const theirs = await share([mine.id], { projectId: BOBS.id });
    expect(theirs.response.statusCode).toBe(404);
  });

  it('refuses a link with nothing that can be shared', async () => {
    const deleted = photo({ deleted: true });
    setup([deleted]);
    const { response } = await share([deleted.id]);
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toContain('None of these photos');
  });

  it('refuses a request without a name or photos, and people who are not signed in', async () => {
    setup([]);
    const empty = await send({
      method: 'POST',
      url: '/shares',
      payload: { name: '', imageIds: [], expiresInDays: 30, downloads: [] },
    });
    expect(empty.statusCode).toBe(400);
    const anonymous = await send(
      {
        method: 'POST',
        url: '/shares',
        payload: { name: 'x', imageIds: [randomUUID()], expiresInDays: 30, downloads: [] },
      },
      null,
    );
    expect(anonymous.statusCode).toBe(401);
  });
});

describe('GET /shares and revoking', () => {
  it("lists the studio's own links only, and turns one off once", async () => {
    const a = photo();
    setup([a, photo({ companyId: 'studio-bob' })]);
    const { share: made } = await share([a.id]);
    expect((await send({ method: 'GET', url: '/shares' }, 'bob')).json().items).toEqual([]);
    expect(
      (await send({ method: 'POST', url: `/shares/${made.id}/revoke` }, 'bob')).statusCode,
    ).toBe(404);
    expect((await send({ method: 'POST', url: `/shares/${made.id}/revoke` })).statusCode).toBe(204);
    expect((await send({ method: 'POST', url: `/shares/${made.id}/revoke` })).statusCode).toBe(404);
    const [listed] = (await send({ method: 'GET', url: '/shares' })).json().items;
    expect(listed).toMatchObject({ id: made.id, state: 'REVOKED' });
  });
});

describe('GET /public/shares/:token', () => {
  it('shows the gallery to anyone with the address, without a login', async () => {
    const a = photo({ filename: 'DSC_0001.NEF' });
    setup([a]);
    const { share: made } = await share([a.id]);
    const response = await send({ method: 'GET', url: `/public/shares/${made.token}` }, null);
    expect(response.statusCode).toBe(200);
    expect(response.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toMatchObject({
      name: 'Priya & Arjun, wedding',
      studioName: 'studio-alice name',
      photos: [
        {
          id: a.id,
          filename: 'DSC_0001.NEF',
          thumbnailUrl: `http://storage.test/thumb/${a.id}`,
          previewUrl: `http://storage.test/preview/${a.id}`,
        },
      ],
    });
  });

  it('stops showing a photo the studio deleted after sharing it', async () => {
    const a = photo();
    const b = photo();
    setup([a, b]);
    const { share: made } = await share([a.id, b.id]);
    b.deleted = true;
    const body = (await send({ method: 'GET', url: `/public/shares/${made.token}` }, null)).json();
    expect(body.photos.map((p: { id: string }) => p.id)).toEqual([a.id]);
  });

  it('answers 404 for a made-up or altered address', async () => {
    const a = photo();
    setup([a]);
    const { share: made } = await share([a.id]);
    const altered = made.token.slice(0, -1) + (made.token.endsWith('A') ? 'B' : 'A');
    for (const token of ['nope', altered, tokens.tokenFor(randomUUID())]) {
      expect((await send({ method: 'GET', url: `/public/shares/${token}` }, null)).statusCode).toBe(
        404,
      );
    }
  });

  it('answers 410 once the link has expired or was turned off', async () => {
    const a = photo();
    const { database } = setup([a]);
    const { share: soon } = await share([a.id], { expiresInDays: 1 });
    const { share: forever } = await share([a.id], { expiresInDays: null });
    database.now = new Date(START.getTime() + 2 * 24 * 60 * 60 * 1000);
    expect(
      (await send({ method: 'GET', url: `/public/shares/${soon.token}` }, null)).statusCode,
    ).toBe(410);
    expect(
      (await send({ method: 'GET', url: `/public/shares/${forever.token}` }, null)).statusCode,
    ).toBe(200);
    await send({ method: 'POST', url: `/shares/${forever.id}/revoke` });
    const gone = await send({ method: 'GET', url: `/public/shares/${forever.token}` }, null);
    expect(gone.statusCode).toBe(410);
    expect(gone.json().error).toBe('This link is no longer available.');
  });

  it("judges expiry by the database's clock, not the API's", async () => {
    const a = photo();
    const { clock, database } = setup([a]);
    const { share: made } = await share([a.id], { expiresInDays: 1 });
    const open = () => send({ method: 'GET', url: `/public/shares/${made.token}` }, null);
    // The API's clock says the link has ended; the database's says it has not.
    clock.now = new Date(START.getTime() + 2 * 24 * 60 * 60 * 1000);
    expect((await open()).statusCode).toBe(200);
    // And the other way round.
    clock.now = START;
    database.now = new Date(START.getTime() + 24 * 60 * 60 * 1000);
    expect((await open()).statusCode).toBe(410);
  });

  it('closes every client route of an expired link, not only the gallery', async () => {
    const a = photo();
    const { database } = setup([a]);
    const { share: made } = await share([a.id], { expiresInDays: 7 });
    database.now = new Date(START.getTime() + 8 * 24 * 60 * 60 * 1000);
    const visitor = randomUUID();
    const answers = await Promise.all([
      send({ method: 'GET', url: `/public/shares/${made.token}/photos/${a.id}/download` }, null),
      app.inject({
        method: 'POST',
        url: `/public/shares/${made.token}/photos/${a.id}/like`,
        headers: { 'x-shotroom-visitor': visitor },
        payload: { liked: true },
      }),
      app.inject({
        method: 'POST',
        url: `/public/shares/${made.token}/visitor`,
        headers: { 'x-shotroom-visitor': visitor },
        payload: { name: 'Priya' },
      }),
    ]);
    expect(answers.map((answer) => answer.statusCode)).toEqual([410, 410, 410]);
  });
});

describe("the studio's own address", () => {
  const at = (url: string, host?: string) =>
    app.inject({ method: 'GET', url, headers: host ? { host } : {} });

  it('gives the same gallery by the studio host and by the /g/{slug} path', async () => {
    const a = photo();
    setup([a]);
    const { share: made } = await share([a.id]);
    const plain = await at(`/public/shares/${made.token}`);
    const byHost = await at(`/public/shares/${made.token}`, 'alice-studio.localhost:5173');
    const byPath = await at(`/public/g/alice-studio/shares/${made.token}`);
    expect([plain.statusCode, byHost.statusCode, byPath.statusCode]).toEqual([200, 200, 200]);
    expect(byHost.json()).toEqual(byPath.json());
    expect(byHost.json()).toEqual(plain.json());
    expect(byHost.json().studio).toMatchObject({
      slug: 'alice-studio',
      displayName: 'studio-alice name',
    });
  });

  it("answers 404 for a link opened under another studio's host or path", async () => {
    const a = photo();
    setup([a]);
    const { share: made } = await share([a.id]);
    for (const response of [
      await at(`/public/shares/${made.token}`, 'bob-studio.localhost:5173'),
      await at(`/public/g/bob-studio/shares/${made.token}`),
      await at(`/public/g/nobody-here/shares/${made.token}`),
    ]) {
      expect(response.statusCode).toBe(404);
    }
  });

  it("refuses every gallery route of a link under another studio's address", async () => {
    const a = photo();
    setup([a]);
    const { share: made } = await share([a.id]);
    const base = `/public/g/bob-studio/shares/${made.token}`;
    const routes = [
      app.inject({ method: 'GET', url: `${base}/photos/${a.id}/download` }),
      app.inject({ method: 'POST', url: `${base}/photos/${a.id}/like`, payload: { liked: true } }),
      app.inject({
        method: 'POST',
        url: `${base}/visitor`,
        payload: { name: 'Priya', email: 'priya@example.test' },
      }),
      app.inject({
        method: 'GET',
        url: `/public/shares/${made.token}/photos/${a.id}/download`,
        headers: { host: 'bob-studio.localhost:5173' },
      }),
    ];
    for (const response of await Promise.all(routes)) expect(response.statusCode).toBe(404);
  });

  it('ignores a host that is not a studio address (the main origin, or a stranger)', async () => {
    const a = photo();
    setup([a]);
    const { share: made } = await share([a.id]);
    expect((await at(`/public/shares/${made.token}`, 'localhost:5173')).statusCode).toBe(200);
    expect((await at(`/public/shares/${made.token}`, 'evil.example')).statusCode).toBe(200);
    // Two labels deep is not a studio.
    expect(
      (await at(`/public/shares/${made.token}`, 'a.bob-studio.localhost:5173')).statusCode,
    ).toBe(200);
  });

  it('tells the studio page who the studio is, by host or path, and 404 for no studio', async () => {
    setup([]);
    const byPath = await at('/public/g/alice-studio/studio');
    const byHost = await at('/public/studio', 'alice-studio.localhost:5173');
    expect(byPath.statusCode).toBe(200);
    expect(byHost.json()).toEqual(byPath.json());
    expect(byPath.json().studio.displayName).toBe('studio-alice name');
    expect((await at('/public/g/nobody-here/studio')).statusCode).toBe(404);
    expect((await at('/public/studio')).statusCode).toBe(404);
  });
});

describe('PATCH /shares/:id', () => {
  const change = (id: string, payload: object, as?: string) =>
    send(
      { method: 'PATCH', url: `/shares/${id}`, payload: { projectId: WEDDING.id, ...payload } },
      as,
    );

  it('changes the end date (counted from the database clock) and the downloads', async () => {
    const a = photo();
    const { database } = setup([a]);
    const { share: made } = await share([a.id], { expiresInDays: 30 });
    database.now = new Date('2026-12-10T08:00:00Z');
    const longer = await change(made.id, { expiresInDays: 90 });
    expect(longer.statusCode).toBe(200);
    expect(longer.json().share).toMatchObject({
      expiresAt: '2027-03-10T08:00:00.000Z',
      downloads: ['ORIGINAL', 'JPEG_COPY', 'WEB_COPY'],
    });
    const webOnly = await change(made.id, {
      expiresInDays: null,
      downloads: ['WEB_COPY', 'WEB_COPY'],
    });
    expect(webOnly.json().share).toMatchObject({ expiresAt: null, downloads: ['WEB_COPY'] });
  });

  it('can reopen an expired link by giving it a new end date', async () => {
    const a = photo();
    const { database } = setup([a]);
    const { share: made } = await share([a.id], { expiresInDays: 7 });
    database.now = new Date(START.getTime() + 8 * 24 * 60 * 60 * 1000);
    expect(
      (await send({ method: 'GET', url: `/public/shares/${made.token}` }, null)).statusCode,
    ).toBe(410);
    await change(made.id, { expiresInDays: 7 });
    expect(
      (await send({ method: 'GET', url: `/public/shares/${made.token}` }, null)).statusCode,
    ).toBe(200);
  });

  it('moves a link to another project only when every photo of it is there (422 otherwise)', async () => {
    const a = photo();
    const b = photo();
    setup([a, b]);
    const { share: made } = await share([a.id, b.id]);
    a.projectId = NEWBORN.id;
    const refused = await change(made.id, { projectId: NEWBORN.id });
    expect(refused.statusCode).toBe(422);
    expect(refused.json().imageId).toBe(b.id);
    b.projectId = NEWBORN.id;
    const moved = await change(made.id, { projectId: NEWBORN.id });
    expect(moved.statusCode).toBe(200);
    expect(moved.json().share.project).toEqual({ id: NEWBORN.id, name: 'Newborn' });
    expect((await change(made.id, { projectId: BOBS.id })).statusCode).toBe(404);
  });

  it("refuses a turned-off link, another studio's link, and a request without the project", async () => {
    const a = photo();
    setup([a, photo({ companyId: 'studio-bob' })]);
    const { share: made } = await share([a.id]);
    expect((await change(made.id, { expiresInDays: 7 }, 'bob')).statusCode).toBe(404);
    expect(
      (await send({ method: 'PATCH', url: `/shares/${made.id}`, payload: { expiresInDays: 7 } }))
        .statusCode,
    ).toBe(400);
    expect((await change(made.id, { expiresInDays: 0 })).statusCode).toBe(400);
    expect((await change(made.id, { downloads: ['PRINT'] })).statusCode).toBe(400);
    await send({ method: 'POST', url: `/shares/${made.id}/revoke` });
    expect((await change(made.id, { expiresInDays: 7 })).statusCode).toBe(404);
  });
});

describe('downloads', () => {
  const download = (token: string, imageId: string, quality: string) =>
    send(
      {
        method: 'GET',
        url: `/public/shares/${token}/photos/${imageId}/download?quality=${quality}`,
      },
      null,
    );

  it('hands the original out under its own name', async () => {
    const a = photo({ filename: 'IMG_0412.CR3' });
    setup([a]);
    const { share: made } = await share([a.id]);
    const response = await download(made.token, a.id, 'ORIGINAL');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'READY',
      url: `http://storage.test/orig/${a.id}?as=IMG_0412.CR3`,
      filename: 'IMG_0412.CR3',
    });
  });

  it('asks the worker for a copy the first time, and hands it out once it exists', async () => {
    const a = photo();
    const { copies } = setup([a]);
    const { share: made } = await share([a.id]);
    const first = await download(made.token, a.id, 'JPEG_COPY');
    expect(first.statusCode).toBe(202);
    expect(first.json()).toEqual({ status: 'PREPARING' });
    expect(copies).toEqual([`JPEG_COPY ${a.id}`]);
    a.copies.JPEG_COPY = `jpeg/${a.id}`;
    const second = await download(made.token, a.id, 'JPEG_COPY');
    expect(second.json()).toMatchObject({ status: 'READY', filename: 'IMG_0412.jpg' });
  });

  it('says plainly when no JPEG can be made from a file', async () => {
    const a = photo({ hasPreview: false });
    setup([a]);
    const { share: made } = await share([a.id]);
    const response = await download(made.token, a.id, 'WEB_COPY');
    expect(response.statusCode).toBe(409);
    expect(response.json().error).toContain('Download the original');
  });

  it('refuses a quality the studio did not allow', async () => {
    const a = photo();
    setup([a]);
    const { share: made } = await share([a.id], { downloads: ['WEB_COPY'] });
    expect((await download(made.token, a.id, 'ORIGINAL')).statusCode).toBe(403);
    expect((await download(made.token, a.id, 'PRINT')).statusCode).toBe(400);
  });

  it('asks the download policy first, and signs nothing when it says no', async () => {
    const a = photo();
    const asked: string[] = [];
    const { signed } = setup([a], {
      downloadPolicy: {
        canDownload: (_link, image, visitor) => {
          asked.push(`${image.imageId} ${visitor.quality}`);
          return { allowed: false, reason: 'Pay for this photo first.' };
        },
      },
    });
    const { share: made } = await share([a.id]);
    const before = signed.length;
    const response = await download(made.token, a.id, 'ORIGINAL');
    expect(response.statusCode).toBe(403);
    expect(response.json().error).toBe('Pay for this photo first.');
    expect(asked).toEqual([`${a.id} ORIGINAL`]);
    expect(signed.length).toBe(before);
  });

  it('refuses downloads in production with the default policy', async () => {
    const a = photo();
    setup([a], {
      downloadPolicy: defaultDownloadPolicy({ NODE_ENV: 'production', PAYMENTS_ENABLED: false }),
    });
    const { share: made } = await share([a.id]);
    expect((await download(made.token, a.id, 'WEB_COPY')).statusCode).toBe(403);
  });

  it('never hands out a photo that is not in the link, even of the same studio', async () => {
    const shared = photo();
    const notShared = photo();
    setup([shared, notShared]);
    const { share: made } = await share([shared.id]);
    expect((await download(made.token, notShared.id, 'ORIGINAL')).statusCode).toBe(404);
  });

  it('lets the studio download its own photos, and only its own', async () => {
    const a = photo();
    setup([a]);
    const own = await send({ method: 'GET', url: `/images/${a.id}/download?quality=ORIGINAL` });
    expect(own.json()).toMatchObject({ status: 'READY' });
    const bob = await send(
      { method: 'GET', url: `/images/${a.id}/download?quality=ORIGINAL` },
      'bob',
    );
    expect(bob.statusCode).toBe(404);
  });

  it('answers 503 when the copy cannot be queued', async () => {
    const a = photo();
    setup([a], {
      jobs: {
        makeCopy: async () => {
          throw new Error('queue down');
        },
      },
    });
    const { share: made } = await share([a.id]);
    expect((await download(made.token, a.id, 'WEB_COPY')).statusCode).toBe(503);
  });
});

describe('copyFilename', () => {
  it('names each copy after the original', () => {
    expect(copyFilename('IMG_0412.CR3', 'ORIGINAL')).toBe('IMG_0412.CR3');
    expect(copyFilename('IMG_0412.CR3', 'JPEG_COPY')).toBe('IMG_0412.jpg');
    expect(copyFilename('IMG_0412.CR3', 'WEB_COPY')).toBe('IMG_0412-web.jpg');
    expect(copyFilename('noextension', 'JPEG_COPY')).toBe('noextension.jpg');
  });
});

describe('protection', () => {
  it('slows down a visitor who makes too many requests', async () => {
    setup([]);
    const url = `/public/shares/${tokens.tokenFor(randomUUID())}`;
    for (let i = 0; i < PUBLIC_REQUESTS_PER_MINUTE; i++) {
      expect((await send({ method: 'GET', url }, null)).statusCode).toBe(404);
    }
    expect((await send({ method: 'GET', url }, null)).statusCode).toBe(429);
  });

  describe('behind a proxy', () => {
    const url = `/public/shares/${'x'.repeat(43)}`;
    const visit = async (forwardedFor: string) =>
      (await app.inject({ method: 'GET', url, headers: { 'x-forwarded-for': forwardedFor } }))
        .statusCode;
    const useUpLimit = async (forwardedFor: string) => {
      for (let i = 0; i < PUBLIC_REQUESTS_PER_MINUTE; i++) await visit(forwardedFor);
    };

    it('counts visitors separately when TRUST_PROXY is set', async () => {
      setup([], { trustProxy: true });
      await useUpLimit('203.0.113.1');
      expect(await visit('203.0.113.1')).toBe(429);
      expect(await visit('203.0.113.2')).toBe(404);
    });

    it('counts them separately when the proxy is on the list (inject connects from 127.0.0.1)', async () => {
      setup([], { trustProxy: ['127.0.0.0/8'] });
      await useUpLimit('203.0.113.1');
      expect(await visit('203.0.113.1')).toBe(429);
      expect(await visit('203.0.113.2')).toBe(404);
      // An address the visitor wrote in front of the one the proxy added does not help.
      expect(await visit('198.51.100.9, 203.0.113.1')).toBe(429);
    });

    it('ignores the header when the proxy is not trusted, so it cannot be used to dodge the limit', async () => {
      for (const trustProxy of [false, ['10.0.0.0/8']]) {
        setup([], { trustProxy });
        await useUpLimit('203.0.113.1');
        expect(await visit('203.0.113.2')).toBe(429);
        await app.close();
      }
    });
  });

  it('sends protective headers', async () => {
    setup([]);
    const response = await send({ method: 'GET', url: '/shares' });
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy']).toContain("default-src 'none'");
  });
});

describe('likes', () => {
  const VISITOR = '0198f0e0-aaaa-7000-8000-000000000001';
  const like = (token: string, imageId: string, liked: unknown, visitor: string | null = VISITOR) =>
    app.inject({
      method: 'POST',
      url: `/public/shares/${token}/photos/${imageId}/like`,
      headers: visitor ? { 'x-shotroom-visitor': visitor } : {},
      payload: { liked },
    });
  const gallery = (token: string, visitor: string | null = VISITOR) =>
    app.inject({
      method: 'GET',
      url: `/public/shares/${token}`,
      headers: visitor ? { 'x-shotroom-visitor': visitor } : {},
    });

  it("remembers a visitor's heart, shows it only to them, and counts it for the studio", async () => {
    const a = photo();
    const b = photo();
    setup([a, b]);
    const { share: made } = await share([a.id, b.id]);
    const response = await like(made.token, a.id, true);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ liked: true });
    const mine = gallery(made.token).then((r) =>
      r.json().photos.map((p: { liked: boolean }) => p.liked),
    );
    expect(await mine).toEqual([true, false]);
    const someoneElse = await gallery(made.token, '0198f0e0-bbbb-7000-8000-000000000002');
    expect(someoneElse.json().photos.map((p: { liked: boolean }) => p.liked)).toEqual([
      false,
      false,
    ]);
    const [listed] = (await send({ method: 'GET', url: '/shares' })).json().items;
    expect(listed.likeCount).toBe(1);
    await like(made.token, a.id, false);
    expect((await gallery(made.token)).json().photos[0].liked).toBe(false);
  });

  it('sends each file width so the browser can pick a sharp one', async () => {
    const a = photo();
    setup([a]);
    const { share: made } = await share([a.id]);
    expect((await gallery(made.token)).json().photos[0]).toMatchObject({
      thumbnailWidth: 480,
      previewWidth: 2048,
      gridWidth: 1080,
    });
  });

  it('asks the worker for a grid image a photo does not have yet, and sends none meanwhile', async () => {
    const old = photo({ hasGrid: false });
    const fresh = photo();
    const { copies } = setup([old, fresh]);
    const { share: made } = await share([old.id, fresh.id]);
    const photos = (await gallery(made.token)).json().photos;
    expect(photos[0]).toMatchObject({ gridUrl: null, gridWidth: null });
    expect(photos[1].gridUrl).toBe(`http://storage.test/grid/${fresh.id}`);
    expect(copies).toEqual([`GRID ${old.id}`]);
  });

  it('refuses a like without a visitor id, on a photo outside the link, or on a closed link', async () => {
    const a = photo();
    const outside = photo();
    setup([a, outside]);
    const { share: made } = await share([a.id]);
    expect((await like(made.token, a.id, true, null)).statusCode).toBe(400);
    expect((await like(made.token, a.id, true, 'not-a-uuid')).statusCode).toBe(400);
    expect((await like(made.token, a.id, 'yes')).statusCode).toBe(400);
    expect((await like(made.token, outside.id, true)).statusCode).toBe(404);
    await send({ method: 'POST', url: `/shares/${made.id}/revoke` });
    expect((await like(made.token, a.id, true)).statusCode).toBe(410);
  });
});

describe('clients', () => {
  const VISITOR = '0198f0e0-cccc-7000-8000-000000000003';
  const headers = { 'x-shotroom-visitor': VISITOR };

  it('learns the name of a visitor and shows the studio who liked and downloaded what', async () => {
    const a = photo({ copies: { WEB_COPY: 'web/a' } });
    setup([a]);
    const { share: made } = await share([a.id]);
    const base = `/public/shares/${made.token}`;

    expect((await app.inject({ method: 'GET', url: base, headers })).json().visitorName).toBeNull();
    const named = await app.inject({
      method: 'POST',
      url: `${base}/visitor`,
      headers,
      payload: { name: 'Priya', email: ' Priya@Example.test ' },
    });
    expect(named.json()).toEqual({ name: 'Priya' });
    expect((await app.inject({ method: 'GET', url: base, headers })).json().visitorName).toBe(
      'Priya',
    );

    await app.inject({
      method: 'POST',
      url: `${base}/photos/${a.id}/like`,
      headers,
      payload: { liked: true },
    });
    const download = await app.inject({
      method: 'GET',
      url: `${base}/photos/${a.id}/download?quality=WEB_COPY`,
      headers,
    });
    expect(download.json().status).toBe('READY');

    const activity = await send({ method: 'GET', url: `/shares/${made.id}/activity` });
    expect(activity.json().visitors).toEqual([
      expect.objectContaining({
        name: 'Priya',
        email: 'priya@example.test',
        likedPhotos: [{ id: a.id, filename: a.filename }],
        downloads: 1,
      }),
    ]);
    const [listed] = (await send({ method: 'GET', url: '/shares' })).json().items;
    expect(listed.downloadCount).toBe(1);
    const clients = (await send({ method: 'GET', url: '/clients' })).json().clients;
    expect(clients).toEqual([expect.objectContaining({ name: 'Priya', likes: 1, downloads: 1 })]);
  });

  it("refuses a bad name or email, and another studio's activity", async () => {
    const a = photo();
    setup([a]);
    const { share: made } = await share([a.id]);
    const identify = (payload: object) =>
      app.inject({ method: 'POST', url: `/public/shares/${made.token}/visitor`, headers, payload });
    expect((await identify({ name: '  ' })).statusCode).toBe(400);
    expect((await identify({ name: 'Priya', email: 'not-an-email' })).statusCode).toBe(400);
    expect((await identify({ name: 'Priya', email: '' })).statusCode).toBe(200);
    expect(
      (await send({ method: 'GET', url: `/shares/${made.id}/activity` }, 'bob')).statusCode,
    ).toBe(404);
  });
});
