import {
  VISITOR_HEADER,
  createShareRequestSchema,
  identifyRequestSchema,
  likeRequestSchema,
  updateShareRequestSchema,
  downloadQualitySchema,
  type ClientListResponse,
  type CreateShareResponse,
  type DownloadQuality,
  type DownloadResponse,
  type GalleryResponse,
  type IdentifyResponse,
  type ShareActivityResponse,
  type LikeResponse,
  type ShareListResponse,
  type ShareSummary,
  type UpdateShareResponse,
} from '@shotroom/shared';
import { studioSlugFromHost } from '@shotroom/config';
import type { UploadStorage } from '@shotroom/storage';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { MemberGuard } from './accounts';
import type { DownloadPolicy } from './download-policy';
import { fail } from './http';
import type { JobQueue } from './jobs';
import type { ShareTokens } from './share-tokens';
import type { DownloadSource, OpenLink, ShareRepo, ShareRow } from './shares';
import { toPublicStudio, type StudioProfileRepo } from './studio-profile';

export interface ShareDeps {
  repo: ShareRepo;
  tokens: ShareTokens;
  storage: UploadStorage;
  jobs: JobQueue;
  /** Decides, before any address is signed, whether a client may have a file. */
  downloadPolicy: DownloadPolicy;
  /** The current time, for the studio's list. Replaceable in tests. Client routes use the database's. */
  now?: () => Date;
  /** Where the web app is served (WEB_ORIGIN). Wildcard entries give each studio an address. */
  origins?: readonly string[];
  /** Studios by their address, for the page around a gallery. Left out: no /public/studio route. */
  profiles?: Pick<StudioProfileRepo, 'findBySlug'>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 24 * 60 * 60 * 1000;

const NOT_FOUND = 'This gallery does not exist. Check the link, or ask the studio for a new one.';
const GONE = 'This link is no longer available.';

function shareState(row: { expiresAt: Date | null; revokedAt: Date | null }, now: Date) {
  if (row.revokedAt) return 'REVOKED' as const;
  if (row.expiresAt && row.expiresAt <= now) return 'EXPIRED' as const;
  return 'ACTIVE' as const;
}

/** "IMG_0412.CR3" becomes "IMG_0412.jpg" for the JPEG copy and "IMG_0412-web.jpg" for the web copy. */
export function copyFilename(original: string, quality: DownloadQuality): string {
  if (quality === 'ORIGINAL') return original;
  const dot = original.lastIndexOf('.');
  const base = dot > 0 ? original.slice(0, dot) : original;
  return quality === 'WEB_COPY' ? `${base}-web.jpg` : `${base}.jpg`;
}

/**
 * Answers a download: a signed address when the file exists, or "preparing" after asking the worker
 * to make the copy. The same rules for the studio and for clients.
 */
async function download(
  source: DownloadSource,
  quality: DownloadQuality,
  deps: ShareDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<DownloadResponse | FastifyReply> {
  const filename = copyFilename(source.filename, quality);
  const key = quality === 'ORIGINAL' ? source.originalKey : source.copies[quality];
  if (key) {
    return {
      status: 'READY',
      url: await deps.storage.signDownload(key, { saveAs: filename }),
      filename,
    };
  }
  if (quality === 'ORIGINAL') throw new Error('unreachable: every source has an original');
  if (!source.canMakeCopies) {
    return fail(reply, 409, 'A JPEG cannot be made from this file. Download the original instead.');
  }
  try {
    await deps.jobs.makeCopy(source.companyId, source.imageId, quality);
  } catch (error) {
    request.log.error({ err: error }, 'could not queue a download copy');
    return fail(reply, 503, 'The copy cannot be prepared right now. Try again in a moment.');
  }
  return reply.code(202).send({ status: 'PREPARING' } satisfies DownloadResponse);
}

/** The random id a client's browser sends for its likes, or null when it is missing or malformed. */
function visitorOf(request: FastifyRequest): string | null {
  const value = request.headers[VISITOR_HEADER];
  return typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null;
}

function readQuality(request: FastifyRequest): DownloadQuality | null {
  const query = request.query as { quality?: unknown };
  const parsed = downloadQualitySchema.safeParse(query.quality ?? 'ORIGINAL');
  return parsed.success ? parsed.data : null;
}

/** 422: a link's photos all belong to its project. Names the first photo that does not. */
function outsideProject(reply: FastifyReply, imageId: string) {
  return reply.code(422).send({
    error: `Photo ${imageId} is not in this project. A link shows only photos of its own project.`,
    imageId,
  });
}

/** Routes for the studio: make, list and turn off links, and download its own photos. */
export function registerStudioShareRoutes(
  app: FastifyInstance,
  deps: ShareDeps,
  guard: MemberGuard,
  /** For turning a link off: only the studio owner. */
  ownerGuard: MemberGuard = guard,
) {
  const now = deps.now ?? (() => new Date());
  const summary = (row: ShareRow): ShareSummary => ({
    id: row.id,
    token: deps.tokens.tokenFor(row.id),
    name: row.name,
    project: row.project,
    photoCount: row.photoCount,
    likeCount: row.likeCount,
    downloadCount: row.downloadCount,
    downloads: row.downloads,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    state: shareState(row, now()),
  });

  app.post('/shares', async (request, reply): Promise<CreateShareResponse | FastifyReply> => {
    const member = await guard(request, reply);
    if (!member) return reply;
    const parsed = createShareRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return fail(
        reply,
        400,
        'Choose the project, give the link a name and choose at least one photo.',
      );
    }
    const { projectId, name, imageIds, expiresInDays, downloads } = parsed.data;
    const result = await deps.repo.create({
      companyId: member.companyId,
      userId: member.userId,
      projectId,
      name,
      imageIds,
      expiresAt: expiresInDays === null ? null : new Date(now().getTime() + expiresInDays * DAY_MS),
      downloads: [...new Set(downloads)],
    });
    if (result.kind === 'missing-project') return fail(reply, 404, 'Project not found.');
    if (result.kind === 'outside-project') return outsideProject(reply, result.imageId);
    if (result.kind === 'nothing-shareable') {
      return fail(reply, 400, 'None of these photos can be shared. Only finished uploads can.');
    }
    return reply.code(201).send({ share: summary(result.row) });
  });

  app.get('/shares', async (request, reply): Promise<ShareListResponse | FastifyReply> => {
    const member = await guard(request, reply);
    if (!member) return reply;
    return { items: (await deps.repo.list(member.companyId)).map(summary) };
  });

  // Who liked and downloaded what through one link.
  app.get<{ Params: { id: string } }>(
    '/shares/:id/activity',
    async (request, reply): Promise<ShareActivityResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const { id } = request.params;
      const visitors = UUID.test(id) ? await deps.repo.activity(member.companyId, id) : null;
      if (!visitors) return fail(reply, 404, 'Link not found.');
      return {
        visitors: visitors.map((visitor) => ({
          ...visitor,
          lastActiveAt: visitor.lastActiveAt.toISOString(),
        })),
      };
    },
  );

  app.get('/clients', async (request, reply): Promise<ClientListResponse | FastifyReply> => {
    const member = await guard(request, reply);
    if (!member) return reply;
    const clients = await deps.repo.clients(member.companyId);
    return {
      clients: clients.map((client) => ({
        ...client,
        firstSeenAt: client.firstSeenAt.toISOString(),
      })),
    };
  });

  app.post<{ Params: { id: string } }>('/shares/:id/revoke', async (request, reply) => {
    const member = await ownerGuard(request, reply);
    if (!member) return reply;
    const { id } = request.params;
    if (!UUID.test(id) || !(await deps.repo.revoke(member.companyId, id, member.userId))) {
      return fail(reply, 404, 'Link not found, or already turned off.');
    }
    return reply.code(204).send();
  });

  // Change when a link ends or what clients may download. A turned-off link cannot be changed.
  app.patch<{ Params: { id: string } }>(
    '/shares/:id',
    async (request, reply): Promise<UpdateShareResponse | FastifyReply> => {
      const member = await ownerGuard(request, reply);
      if (!member) return reply;
      const parsed = updateShareRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return fail(
          reply,
          400,
          "Send the link's project, and an end date (7 to 365 days, or none) or the downloads.",
        );
      }
      const { id } = request.params;
      const { projectId, expiresInDays, downloads } = parsed.data;
      const result = UUID.test(id)
        ? await deps.repo.update({
            companyId: member.companyId,
            shareLinkId: id,
            projectId,
            expiresInDays,
            downloads: downloads && [...new Set(downloads)],
          })
        : ({ kind: 'missing' } as const);
      if (result.kind === 'missing') return fail(reply, 404, 'Link not found, or turned off.');
      if (result.kind === 'missing-project') return fail(reply, 404, 'Project not found.');
      if (result.kind === 'outside-project') return outsideProject(reply, result.imageId);
      return { share: summary(result.row) };
    },
  );

  app.get<{ Params: { imageId: string } }>(
    '/images/:imageId/download',
    async (request, reply): Promise<DownloadResponse | FastifyReply> => {
      const member = await guard(request, reply);
      if (!member) return reply;
      const quality = readQuality(request);
      if (!quality) return fail(reply, 400, 'Choose ORIGINAL, JPEG_COPY or WEB_COPY.');
      const { imageId } = request.params;
      const source = UUID.test(imageId)
        ? await deps.repo.findStudioImage(member.companyId, imageId)
        : null;
      if (!source) return fail(reply, 404, 'Photo not found.');
      return download(source, quality, deps, request, reply);
    },
  );
}

/**
 * Routes for clients. No login: the token is the key. Everything a client sees goes through
 * `repo.gallery` and `repo.findSharedImage`, which only return photos of that link.
 */
/**
 * Requests one address (one visitor) may make to the client routes per minute. A gallery opens with
 * one request; the rest is room for downloads. Guessing tokens at this pace is hopeless (128 bits).
 */
export const PUBLIC_REQUESTS_PER_MINUTE = 120;

/**
 * The studio a client's request is for, when it names one: the /g/{slug} path, or else a studio host
 * such as rao.shootroom.app. Null at the main address, where the token alone decides.
 */
function studioOfRequest(request: FastifyRequest, origins: readonly string[]): string | null {
  const { slug } = request.params as { slug?: string };
  if (slug !== undefined) return slug.toLowerCase();
  return studioSlugFromHost(request.host, origins);
}

/**
 * The client gallery's routes, twice: at /public/... (the main address, or a studio's own host) and
 * at /public/g/{slug}/... (the path fallback). Both answer the same gallery. A link opened under
 * another studio's name or host answers 404, exactly like a link that does not exist.
 */
export function registerPublicShareRoutes(app: FastifyInstance, deps: ShareDeps) {
  void app.register(async (scope) => publicRoutes(scope, deps), { prefix: '/public' });
  void app.register(async (scope) => publicRoutes(scope, deps), { prefix: '/public/g/:slug' });
}

function publicRoutes(app: FastifyInstance, deps: ShareDeps) {
  const origins = deps.origins ?? [];
  const limited = {
    config: { rateLimit: { max: PUBLIC_REQUESTS_PER_MINUTE, timeWindow: '1 minute' } },
  };

  // Client pages must never end up in a search engine or a shared cache.
  app.addHook('onSend', async (request, reply) => {
    if (request.url.startsWith('/public/')) {
      void reply.header('x-robots-tag', 'noindex, nofollow');
      void reply.header('cache-control', 'no-store');
      void reply.header('referrer-policy', 'no-referrer');
    }
  });

  /**
   * The link behind a token, when clients may use it; otherwise answers 404 (no such link, or one of
   * another studio than the host or path names) or 410 (expired or turned off, judged by the
   * database's clock). Every client route goes through here.
   */
  async function openLink(token: string, request: FastifyRequest, reply: FastifyReply) {
    const id = deps.tokens.idFromToken(token);
    const link = id ? await deps.repo.findLink(id) : null;
    const studio = studioOfRequest(request, origins);
    if (!id || !link || (studio !== null && studio !== link.studioSlug)) {
      void fail(reply, 404, NOT_FOUND);
      return null;
    }
    if (shareState(link, link.checkedAt) !== 'ACTIVE') {
      void fail(reply, 410, GONE);
      return null;
    }
    const open: OpenLink = { companyId: link.companyId, shareLinkId: id };
    return { id, link, open };
  }

  // The studio around a gallery, before (or without) a link: its name, logo and colour.
  app.get('/studio', limited, async (request, reply) => {
    const slug = studioOfRequest(request, origins);
    const row = slug && deps.profiles ? await deps.profiles.findBySlug(slug) : null;
    if (!row) return fail(reply, 404, 'Studio not found.');
    return { studio: await toPublicStudio(row, deps.storage) };
  });

  app.get<{ Params: { token: string } }>(
    '/shares/:token',
    limited,
    async (request, reply): Promise<GalleryResponse | FastifyReply> => {
      const opened = await openLink(request.params.token, request, reply);
      if (!opened) return reply;
      const gallery = await deps.repo.gallery(opened.open, visitorOf(request));
      if (!gallery) return fail(reply, 404, NOT_FOUND);
      // Photos processed before grid images existed get one now; until then the browser uses the
      // thumbnail or the preview. Asking twice is harmless: the queue keeps one job per photo.
      const missing = gallery.photos.filter((photo) => !photo.gridKey);
      if (missing.length > 0) {
        const { companyId } = opened.open;
        void Promise.all(
          missing.map((photo) => deps.jobs.makeCopy(companyId, photo.id, 'GRID')),
        ).catch((error: unknown) =>
          request.log.warn({ err: error }, 'could not queue grid images'),
        );
      }
      return {
        name: gallery.name,
        studioName: gallery.studioName,
        studio: await toPublicStudio(gallery.studio, deps.storage),
        expiresAt: gallery.expiresAt?.toISOString() ?? null,
        downloads: gallery.downloads,
        photos: await Promise.all(
          gallery.photos.map(async (photo) => ({
            id: photo.id,
            filename: photo.filename,
            width: photo.width,
            height: photo.height,
            thumbnailUrl: await deps.storage.signDownload(photo.thumbnailKey),
            previewUrl: await deps.storage.signDownload(photo.previewKey),
            gridUrl: photo.gridKey ? await deps.storage.signDownload(photo.gridKey) : null,
            thumbnailWidth: photo.thumbnailWidth,
            previewWidth: photo.previewWidth,
            gridWidth: photo.gridWidth,
            liked: photo.liked,
          })),
        ),
        visitorName: gallery.visitorName,
      };
    },
  );

  app.get<{ Params: { token: string; imageId: string } }>(
    '/shares/:token/photos/:imageId/download',
    limited,
    async (request, reply): Promise<DownloadResponse | FastifyReply> => {
      const opened = await openLink(request.params.token, request, reply);
      if (!opened) return reply;
      const quality = readQuality(request);
      if (!quality) return fail(reply, 400, 'Choose ORIGINAL, JPEG_COPY or WEB_COPY.');
      if (!opened.link.downloads.includes(quality)) {
        return fail(reply, 403, 'The studio has not allowed this download.');
      }
      const { imageId } = request.params;
      const source = UUID.test(imageId)
        ? await deps.repo.findSharedImage(opened.open, imageId)
        : null;
      if (!source) return fail(reply, 404, 'Photo not found.');
      const decision = await deps.downloadPolicy.canDownload(opened.link, source, {
        visitorId: visitorOf(request),
        quality,
      });
      if (!decision.allowed) return fail(reply, 403, decision.reason);
      const answer = await download(source, quality, deps, request, reply);
      // A download counts once the client gets the file's address, not while the copy is made.
      if (!reply.sent && 'status' in answer && answer.status === 'READY') {
        await deps.repo
          .recordDownload(opened.open, { imageId, quality, visitorId: visitorOf(request) })
          .catch((error: unknown) => request.log.warn({ err: error }, 'could not note a download'));
      }
      return answer;
    },
  );

  // The client's name (and email, if they like), so the studio knows whose likes these are.
  app.post<{ Params: { token: string } }>(
    '/shares/:token/visitor',
    limited,
    async (request, reply): Promise<IdentifyResponse | FastifyReply> => {
      const opened = await openLink(request.params.token, request, reply);
      if (!opened) return reply;
      const visitorId = visitorOf(request);
      if (!visitorId) return fail(reply, 400, 'Reload the page and try again.');
      const body = identifyRequestSchema.safeParse(request.body);
      if (!body.success)
        return fail(reply, 400, 'Enter your name, and a valid email if you add one.');
      await deps.repo.identify(opened.open, { visitorId, ...body.data });
      return { name: body.data.name };
    },
  );

  app.post<{ Params: { token: string; imageId: string } }>(
    '/shares/:token/photos/:imageId/like',
    limited,
    async (request, reply): Promise<LikeResponse | FastifyReply> => {
      const opened = await openLink(request.params.token, request, reply);
      if (!opened) return reply;
      const visitorId = visitorOf(request);
      if (!visitorId) return fail(reply, 400, 'Reload the page and try again.');
      const body = likeRequestSchema.safeParse(request.body);
      if (!body.success) return fail(reply, 400, 'Say whether the photo is liked.');
      const { imageId } = request.params;
      const found =
        UUID.test(imageId) &&
        (await deps.repo.setLike(opened.open, { imageId, visitorId, liked: body.data.liked }));
      if (!found) return fail(reply, 404, 'Photo not found.');
      return { liked: body.data.liked };
    },
  );
}
