import type { Db, ImageVersionKind } from '@shotroom/db';
import type { DownloadQuality } from '@shotroom/shared';
import { istToday } from '@shotroom/shared';
import { advanceDelivery, recordActivity } from './activity';

/** A share link as the database holds it. */
export interface ShareRow {
  id: string;
  name: string;
  project: { id: string; name: string };
  photoCount: number;
  likeCount: number;
  downloadCount: number;
  downloads: DownloadQuality[];
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

/** What decides whether a client may use a link at all. */
export interface LinkRow {
  /** The link's studio. Every later query for this client loads with it. */
  companyId: string;
  /** The studio's address, to check against the gallery's host or /g/{slug} path. */
  studioSlug: string;
  expiresAt: Date | null;
  revokedAt: Date | null;
  downloads: DownloadQuality[];
  /**
   * The database's clock when the link was read. Expiry is judged against it, not the API's clock,
   * so every API instance agrees on the moment a link ends.
   */
  checkedAt: Date;
}

/** The studio as its galleries show it, before the logo address is signed. */
export interface StudioBrandRow {
  slug: string;
  displayName: string;
  tagline: string | null;
  accentColor: string | null;
  logoKey: string | null;
}

/** A link, found by its token, and its studio: what every client route starts from. */
export interface OpenLink {
  companyId: string;
  shareLinkId: string;
}

/** What a client may see through one link, before addresses are signed. */
export interface GalleryRow {
  name: string;
  studioName: string;
  studio: StudioBrandRow;
  expiresAt: Date | null;
  revokedAt: Date | null;
  downloads: DownloadQuality[];
  photos: {
    id: string;
    filename: string;
    width: number | null;
    height: number | null;
    thumbnailKey: string;
    previewKey: string;
    /** Null for a photo processed before grid images existed. */
    gridKey: string | null;
    thumbnailWidth: number | null;
    previewWidth: number | null;
    gridWidth: number | null;
    liked: boolean;
  }[];
  /** The name this visitor gave, when they gave one. */
  visitorName: string | null;
}

/** One person's activity on one link. Browsers of the same client are merged. */
export interface VisitorRow {
  name: string | null;
  email: string | null;
  likedPhotos: { id: string; filename: string }[];
  downloads: number;
  lastActiveAt: Date;
}

export interface ClientRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  projects: { id: string; name: string }[];
  links: { id: string; name: string }[];
  likes: number;
  downloads: number;
  firstSeenAt: Date;
}

/** Everything needed to hand out one file of a photo. */
export interface DownloadSource {
  companyId: string;
  imageId: string;
  filename: string;
  originalKey: string;
  /** False when the worker found no picture to work from (a RAW file with no preview inside). */
  canMakeCopies: boolean;
  copies: Partial<Record<'JPEG_COPY' | 'WEB_COPY', string>>;
}

/** What making a link did. */
export type ShareCreate =
  | { kind: 'created'; row: ShareRow }
  /** The studio has no such project, or it was deleted. */
  | { kind: 'missing-project' }
  /** The first id, in the order given, that is not a photo of the project (or of the studio). */
  | { kind: 'outside-project'; imageId: string }
  /** Every photo is of the project, but none can be shared yet (unfinished or deleted). */
  | { kind: 'nothing-shareable' };

export type ShareUpdate =
  | { kind: 'updated'; row: ShareRow }
  /** No such link in the studio, or it was turned off. */
  | { kind: 'missing' }
  | { kind: 'missing-project' }
  /** The first photo of the link, in the client's order, that is not of the new project. */
  | { kind: 'outside-project'; imageId: string };

export interface ShareRepo {
  /**
   * Creates a link for one project with its photos among `imageIds` that can be shared (uploaded,
   * not deleted), in the order given. Every id must be a photo of that project. The activity log
   * gets a "share link made" line, naming `userId`, in the same transaction.
   */
  create(input: {
    companyId: string;
    userId: string;
    projectId: string;
    name: string;
    imageIds: string[];
    expiresAt: Date | null;
    downloads: DownloadQuality[];
  }): Promise<ShareCreate>;
  /** The studio's links, newest first. */
  list(companyId: string): Promise<ShareRow[]>;
  /** Turns a link off. False when the studio has no such link, or it was already off. */
  /** Turns a live link off, and logs it naming `actorUserId`. False when there is none. */
  revoke(companyId: string, shareLinkId: string, actorUserId?: string): Promise<boolean>;
  /**
   * Changes a link's project, when it ends and what clients may download. `expiresInDays` counts
   * from the database's clock; null means no end date; left out keeps the current one. A link that
   * was turned off cannot be changed (it stays off). Another project is refused unless every photo
   * of the link belongs to it.
   */
  update(input: {
    companyId: string;
    shareLinkId: string;
    projectId: string;
    expiresInDays?: number | null;
    downloads?: DownloadQuality[];
  }): Promise<ShareUpdate>;
  /**
   * A link's studio, state and what it allows, or null when it does not exist (or its studio was
   * removed). The one query of a client's visit that is not scoped to a studio: it is how the studio
   * is found. Every other client method takes the OpenLink it returns.
   */
  findLink(shareLinkId: string): Promise<LinkRow | null>;
  /**
   * The only way a client reaches photos. Shows a photo only when it is in this link, belongs to the
   * link's studio, is not deleted, and has its preview and thumbnail. Expiry is the caller's check.
   */
  gallery(link: OpenLink, visitorId: string | null): Promise<GalleryRow | null>;
  /**
   * Puts or takes away one visitor's heart on one photo of a link. False when the photo is not
   * visible through that link (the same rules as `gallery`).
   */
  setLike(
    link: OpenLink,
    input: { imageId: string; visitorId: string; liked: boolean },
  ): Promise<boolean>;
  /** One photo for a client download, under exactly the same rules as `gallery`. */
  findSharedImage(link: OpenLink, imageId: string): Promise<DownloadSource | null>;
  /** One photo of the studio's own library, for the studio's own download. */
  findStudioImage(companyId: string, imageId: string): Promise<DownloadSource | null>;
  /**
   * Links a visitor of a link to a client of the link's studio: the client with this email when
   * there is one, otherwise a new client. Giving a name again renames that visitor's client.
   */
  identify(
    link: OpenLink,
    input: { visitorId: string; name: string; email?: string },
  ): Promise<void>;
  /** Notes one file a client downloaded. */
  recordDownload(
    link: OpenLink,
    input: { imageId: string; quality: DownloadQuality; visitorId: string | null },
  ): Promise<void>;
  /** Who liked and downloaded what through one link of the studio. Null when it has no such link. */
  activity(companyId: string, shareLinkId: string): Promise<VisitorRow[] | null>;
  /** The studio's clients, newest first. */
  clients(companyId: string): Promise<ClientRow[]>;
}

/** The photos a link may show: never another studio's, never a deleted or unfinished one. */
function visibleImage(companyId: string) {
  return { companyId, deletedAt: null, status: 'UPLOADED' as const };
}

const SHARE_SELECT = {
  id: true,
  name: true,
  project: { select: { id: true, name: true } },
  downloads: true,
  createdAt: true,
  expiresAt: true,
  revokedAt: true,
  _count: { select: { images: true, likes: true, downloadEvents: true } },
} as const;

function toShareRow(link: {
  id: string;
  name: string;
  project: { id: string; name: string };
  downloads: DownloadQuality[];
  createdAt: Date;
  expiresAt: Date | null;
  revokedAt: Date | null;
  _count: { images: number; likes: number; downloadEvents: number };
}): ShareRow {
  const { _count, ...rest } = link;
  return {
    ...rest,
    photoCount: _count.images,
    likeCount: _count.likes,
    downloadCount: _count.downloadEvents,
  };
}

const SOURCE_KINDS: ImageVersionKind[] = ['ORIGINAL', 'PREVIEW', 'JPEG_COPY', 'WEB_COPY'];
const SOURCE_VERSIONS = {
  versions: {
    where: { kind: { in: SOURCE_KINDS } },
    select: { kind: true, storageKey: true },
  },
};

function toSource(image: {
  id: string;
  companyId: string;
  originalFilename: string;
  versions: { kind: string; storageKey: string }[];
}): DownloadSource | null {
  const key = (kind: string) => image.versions.find((version) => version.kind === kind)?.storageKey;
  const originalKey = key('ORIGINAL');
  if (!originalKey) return null;
  const copies: DownloadSource['copies'] = {};
  const jpeg = key('JPEG_COPY');
  const web = key('WEB_COPY');
  if (jpeg) copies.JPEG_COPY = jpeg;
  if (web) copies.WEB_COPY = web;
  return {
    companyId: image.companyId,
    imageId: image.id,
    filename: image.originalFilename,
    originalKey,
    canMakeCopies: key('PREVIEW') !== undefined,
    copies,
  };
}

/** The database's clock, optionally some days ahead. */
async function databaseNow(db: Db, plusDays = 0): Promise<Date> {
  const [row] = await db.$queryRaw<
    { at: Date }[]
  >`SELECT now() + make_interval(days => ${plusDays}::int) AS at`;
  if (!row) throw new Error('the database did not tell the time');
  return row.at;
}

export function createPrismaShareRepo(prisma: Db): ShareRepo {
  // A client's token names a link, and the link names its studio. Only that first read is unscoped.
  const tokenLookup = prisma.$unscoped('resolving tenancy: a gallery link by its token');
  return {
    async create({ companyId, userId, projectId, name, imageIds, expiresAt, downloads }) {
      return prisma.$transaction(async (tx): Promise<ShareCreate> => {
        const project = await tx.project.findFirst({
          where: { id: projectId, companyId, deletedAt: null },
          select: { id: true },
        });
        if (!project) return { kind: 'missing-project' };
        const wanted = [...new Set(imageIds)];
        // Deleted and unfinished photos of the project are left out, as before; another
        // project's (or studio's) photo is refused.
        const ofProject = await tx.image.findMany({
          where: { id: { in: wanted }, companyId, projectId },
          select: { id: true, deletedAt: true, status: true },
        });
        const inProject = new Set(ofProject.map((image) => image.id));
        const outside = wanted.find((id) => !inProject.has(id));
        if (outside) return { kind: 'outside-project', imageId: outside };
        const usable = new Set(
          ofProject
            .filter((image) => !image.deletedAt && image.status === 'UPLOADED')
            .map((image) => image.id),
        );
        const ordered = wanted.filter((id) => usable.has(id));
        if (ordered.length === 0) return { kind: 'nothing-shareable' };
        const link = await tx.shareLink.create({
          data: {
            companyId,
            projectId,
            createdById: userId,
            name,
            expiresAt,
            downloads,
            images: {
              create: ordered.map((imageId, position) => ({ imageId, companyId, position })),
            },
          },
          select: SHARE_SELECT,
        });
        await recordActivity(tx, {
          kind: 'share.created',
          companyId,
          projectId,
          actor: { userId },
          payload: { shareLinkId: link.id, name: link.name, photoCount: ordered.length },
        });
        // A live link: the gallery is sent.
        await advanceDelivery(tx, companyId, projectId, 'GALLERY_SENT', { userId });
        return { kind: 'created', row: toShareRow(link) };
      });
    },

    async list(companyId) {
      const links = await prisma.shareLink.findMany({
        where: { companyId },
        orderBy: { createdAt: 'desc' },
        take: 500,
        select: SHARE_SELECT,
      });
      return links.map(toShareRow);
    },

    async revoke(companyId, shareLinkId, actorUserId) {
      return prisma.$transaction(async (tx) => {
        const [link] = await tx.shareLink.updateManyAndReturn({
          where: { id: shareLinkId, companyId, revokedAt: null },
          data: { revokedAt: new Date() },
          select: { id: true, name: true, projectId: true },
        });
        if (!link) return false;
        await recordActivity(tx, {
          kind: 'share.revoked',
          companyId,
          projectId: link.projectId,
          actor: actorUserId ? { userId: actorUserId } : null,
          payload: { shareLinkId: link.id, name: link.name },
        });
        return true;
      });
    },

    async update({ companyId, shareLinkId, projectId, expiresInDays, downloads }) {
      const data: { projectId: string; expiresAt?: Date | null; downloads?: DownloadQuality[] } = {
        projectId,
      };
      if (downloads !== undefined) data.downloads = downloads;
      if (expiresInDays !== undefined) {
        data.expiresAt = expiresInDays === null ? null : await databaseNow(prisma, expiresInDays);
      }
      return prisma.$transaction(async (tx): Promise<ShareUpdate> => {
        const link = await tx.shareLink.findFirst({
          where: { id: shareLinkId, companyId, revokedAt: null },
          select: { projectId: true },
        });
        if (!link) return { kind: 'missing' };
        if (link.projectId !== projectId) {
          const project = await tx.project.findFirst({
            where: { id: projectId, companyId, deletedAt: null },
            select: { id: true },
          });
          if (!project) return { kind: 'missing-project' };
          const outside = await tx.shareLinkImage.findFirst({
            where: { shareLinkId, companyId, image: { projectId: { not: projectId } } },
            orderBy: { position: 'asc' },
            select: { imageId: true },
          });
          if (outside) return { kind: 'outside-project', imageId: outside.imageId };
        }
        // Scoped to the studio and to links still on, in the same statement as the change.
        const result = await tx.shareLink.updateMany({
          where: { id: shareLinkId, companyId, revokedAt: null },
          data,
        });
        if (result.count === 0) return { kind: 'missing' };
        const row = await tx.shareLink.findFirstOrThrow({
          where: { id: shareLinkId, companyId },
          select: SHARE_SELECT,
        });
        return { kind: 'updated', row: toShareRow(row) };
      });
    },

    async findLink(shareLinkId) {
      const [link, checkedAt] = await Promise.all([
        tokenLookup.shareLink.findUnique({
          where: { id: shareLinkId },
          select: {
            companyId: true,
            expiresAt: true,
            revokedAt: true,
            downloads: true,
            company: { select: { deletedAt: true, slug: true } },
          },
        }),
        databaseNow(prisma),
      ]);
      if (!link || link.company.deletedAt) return null;
      return {
        companyId: link.companyId,
        studioSlug: link.company.slug,
        expiresAt: link.expiresAt,
        revokedAt: link.revokedAt,
        downloads: link.downloads,
        checkedAt,
      };
    },

    async gallery({ companyId, shareLinkId }, visitorId) {
      const link = await prisma.shareLink.findFirst({
        where: { id: shareLinkId, companyId },
        include: {
          company: {
            select: {
              name: true,
              slug: true,
              deletedAt: true,
              profile: {
                select: {
                  displayName: true,
                  tagline: true,
                  accentColor: true,
                  suggestedAccent: true,
                  logoKey: true,
                },
              },
            },
          },
        },
      });
      if (!link || link.company.deletedAt) return null;
      const entries = await prisma.shareLinkImage.findMany({
        where: { shareLinkId, companyId: link.companyId, image: visibleImage(link.companyId) },
        orderBy: { position: 'asc' },
        select: {
          image: {
            select: {
              id: true,
              originalFilename: true,
              width: true,
              height: true,
              versions: {
                where: { kind: { in: ['PREVIEW', 'THUMBNAIL', 'GRID'] } },
                select: { kind: true, storageKey: true, width: true },
              },
            },
          },
        },
      });
      const liked = new Set(
        visitorId
          ? (
              await prisma.shareLike.findMany({
                where: { shareLinkId, companyId, visitorId },
                select: { imageId: true },
              })
            ).map((like) => like.imageId)
          : [],
      );
      const photos = entries.flatMap(({ image }) => {
        const thumbnail = image.versions.find((v) => v.kind === 'THUMBNAIL');
        const preview = image.versions.find((v) => v.kind === 'PREVIEW');
        const grid = image.versions.find((v) => v.kind === 'GRID');
        if (!thumbnail || !preview) return [];
        return [
          {
            id: image.id,
            filename: image.originalFilename,
            width: image.width,
            height: image.height,
            thumbnailKey: thumbnail.storageKey,
            previewKey: preview.storageKey,
            gridKey: grid?.storageKey ?? null,
            thumbnailWidth: thumbnail.width,
            previewWidth: preview.width,
            gridWidth: grid?.width ?? null,
            liked: liked.has(image.id),
          },
        ];
      });
      const visitor = visitorId
        ? await prisma.clientVisitor.findUnique({
            where: { companyId_visitorId: { companyId: link.companyId, visitorId } },
            select: { client: { select: { name: true } } },
          })
        : null;
      const open = !link.revokedAt && (!link.expiresAt || link.expiresAt > new Date());
      if (open) {
        await galleryLine(prisma, 'share.opened', link, visitorId ?? 'unknown');
      }
      const profile = link.company.profile;
      return {
        name: link.name,
        studioName: profile?.displayName ?? link.company.name,
        studio: {
          slug: link.company.slug,
          displayName: profile?.displayName ?? link.company.name,
          tagline: profile?.tagline ?? null,
          // The owner's accent, or else the one suggested from the logo.
          accentColor: profile?.accentColor ?? profile?.suggestedAccent ?? null,
          logoKey: profile?.logoKey ?? null,
        },
        expiresAt: link.expiresAt,
        revokedAt: link.revokedAt,
        downloads: link.downloads,
        photos,
        visitorName: visitor?.client.name ?? null,
      };
    },

    async setLike({ companyId, shareLinkId }, { imageId, visitorId, liked }) {
      const entry = await prisma.shareLinkImage.findFirst({
        where: { shareLinkId, imageId, companyId },
        select: {
          companyId: true,
          image: { select: { companyId: true, deletedAt: true, status: true } },
        },
      });
      const visible =
        entry &&
        entry.image.companyId === entry.companyId &&
        entry.image.deletedAt === null &&
        entry.image.status === 'UPLOADED';
      if (!visible) return false;
      const id = { shareLinkId_imageId_visitorId: { shareLinkId, imageId, visitorId } };
      if (liked) {
        await prisma.shareLike.upsert({
          where: { ...id, companyId },
          create: { shareLinkId, imageId, visitorId, companyId: entry.companyId },
          update: {},
        });
        const link = await prisma.shareLink.findFirst({
          where: { id: shareLinkId, companyId },
          select: { id: true, name: true, projectId: true, companyId: true },
        });
        if (link) await galleryLine(prisma, 'photos.liked', link, 'all');
      } else {
        await prisma.shareLike.deleteMany({
          where: { shareLinkId, imageId, visitorId, companyId },
        });
      }
      return true;
    },

    async findSharedImage({ companyId, shareLinkId }, imageId) {
      const entry = await prisma.shareLinkImage.findFirst({
        where: { shareLinkId, imageId, companyId },
        select: {
          companyId: true,
          image: {
            select: {
              id: true,
              originalFilename: true,
              companyId: true,
              deletedAt: true,
              status: true,
              ...SOURCE_VERSIONS,
            },
          },
        },
      });
      const image = entry?.image;
      if (
        !entry ||
        !image ||
        image.companyId !== entry.companyId ||
        image.deletedAt !== null ||
        image.status !== 'UPLOADED'
      ) {
        return null;
      }
      return toSource(image);
    },

    async findStudioImage(companyId, imageId) {
      const image = await prisma.image.findFirst({
        where: { id: imageId, ...visibleImage(companyId) },
        select: { id: true, companyId: true, originalFilename: true, ...SOURCE_VERSIONS },
      });
      return image ? toSource(image) : null;
    },
    async identify({ companyId }, { visitorId, name, email }) {
      await prisma.$transaction(async (tx) => {
        const current = await tx.clientVisitor.findUnique({
          where: { companyId_visitorId: { companyId, visitorId } },
          select: { client: { select: { id: true, email: true } } },
        });
        const byEmail = email
          ? await tx.client.findUnique({ where: { companyId_email: { companyId, email } } })
          : null;
        let clientId: string;
        if (byEmail) {
          clientId = byEmail.id;
          await tx.client.updateMany({ where: { id: clientId, companyId }, data: { name } });
        } else if (current && (!email || !current.client.email)) {
          // The same browser corrects its name, or adds an email for the first time.
          clientId = current.client.id;
          await tx.client.updateMany({ where: { id: clientId, companyId }, data: { name, email } });
        } else {
          clientId = (await tx.client.create({ data: { companyId, name, email } })).id;
        }
        await tx.clientVisitor.upsert({
          where: { companyId_visitorId: { companyId, visitorId } },
          create: { companyId, visitorId, clientId },
          update: { clientId },
        });
      });
    },

    async recordDownload({ companyId, shareLinkId }, { imageId, quality, visitorId }) {
      await prisma.downloadEvent.create({
        data: { companyId, shareLinkId, imageId, quality, visitorId },
      });
      const link = await prisma.shareLink.findFirst({
        where: { id: shareLinkId, companyId },
        select: { id: true, name: true, projectId: true, companyId: true },
      });
      if (link) await galleryLine(prisma, 'download.requested', link, 'all');
    },

    async activity(companyId, shareLinkId) {
      const link = await prisma.shareLink.findFirst({
        where: { id: shareLinkId, companyId },
        select: { id: true },
      });
      if (!link) return null;
      const [likes, downloads] = await Promise.all([
        prisma.shareLike.findMany({
          where: { shareLinkId, companyId, image: { deletedAt: null } },
          select: {
            visitorId: true,
            createdAt: true,
            image: { select: { id: true, originalFilename: true } },
          },
          orderBy: { createdAt: 'asc' },
        }),
        prisma.downloadEvent.findMany({
          where: { shareLinkId, companyId },
          select: { visitorId: true, createdAt: true },
        }),
      ]);
      const visitorIds = [
        ...new Set(
          [...likes, ...downloads].flatMap((row) => (row.visitorId ? [row.visitorId] : [])),
        ),
      ];
      const known = await prisma.clientVisitor.findMany({
        where: { companyId, visitorId: { in: visitorIds } },
        select: { visitorId: true, client: { select: { id: true, name: true, email: true } } },
      });
      const clientOf = new Map(known.map((row) => [row.visitorId, row.client]));
      // One row per client; browsers that gave no name are each their own row.
      const people = new Map<string, VisitorRow & { liked: Set<string> }>();
      const personFor = (visitorId: string | null, at: Date) => {
        const client = visitorId ? clientOf.get(visitorId) : undefined;
        const key = client ? `client:${client.id}` : `visitor:${visitorId ?? 'unknown'}`;
        let person = people.get(key);
        if (!person) {
          person = {
            name: client?.name ?? null,
            email: client?.email ?? null,
            likedPhotos: [],
            downloads: 0,
            lastActiveAt: at,
            liked: new Set(),
          };
          people.set(key, person);
        }
        if (at > person.lastActiveAt) person.lastActiveAt = at;
        return person;
      };
      for (const like of likes) {
        const person = personFor(like.visitorId, like.createdAt);
        if (!person.liked.has(like.image.id)) {
          person.liked.add(like.image.id);
          person.likedPhotos.push({ id: like.image.id, filename: like.image.originalFilename });
        }
      }
      for (const download of downloads)
        personFor(download.visitorId, download.createdAt).downloads++;
      return [...people.values()]
        .map(({ liked: _liked, ...person }) => person)
        .sort((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime());
    },

    async clients(companyId) {
      const clients = await prisma.client.findMany({
        where: { companyId, deletedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 1000,
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          createdAt: true,
          visitors: { select: { visitorId: true } },
          projects: {
            where: { deletedAt: null },
            orderBy: { createdAt: 'desc' },
            select: { id: true, name: true },
          },
        },
      });
      const visitorIds = clients.flatMap((client) => client.visitors.map((v) => v.visitorId));
      const [likes, downloads] = await Promise.all([
        prisma.shareLike.findMany({
          where: { companyId, visitorId: { in: visitorIds } },
          select: { visitorId: true, shareLink: { select: { id: true, name: true } } },
        }),
        prisma.downloadEvent.findMany({
          where: { companyId, visitorId: { in: visitorIds } },
          select: { visitorId: true, shareLink: { select: { id: true, name: true } } },
        }),
      ]);
      return clients.map((client) => {
        const mine = new Set(client.visitors.map((v) => v.visitorId));
        const myLikes = likes.filter((like) => mine.has(like.visitorId));
        const myDownloads = downloads.filter((d) => d.visitorId && mine.has(d.visitorId));
        const links = new Map(
          [...myLikes, ...myDownloads].map(({ shareLink }) => [shareLink.id, shareLink]),
        );
        return {
          id: client.id,
          name: client.name,
          email: client.email,
          phone: client.phone,
          projects: client.projects,
          links: [...links.values()],
          likes: myLikes.length,
          downloads: myDownloads.length,
          firstSeenAt: client.createdAt,
        };
      });
    },
  };
}

/**
 * A line for what a client did in a gallery: one per link (and per browser, for opening) and IST
 * day, counted, so a busy gallery does not flood the log. No person did it: the actor is empty.
 */
async function galleryLine(
  prisma: Db,
  kind: 'share.opened' | 'photos.liked' | 'download.requested',
  link: { id: string; name: string; projectId: string; companyId: string },
  who: string,
): Promise<void> {
  await recordActivity(prisma, {
    kind,
    companyId: link.companyId,
    projectId: link.projectId,
    actor: null,
    payload: { shareLinkId: link.id, name: link.name },
    groupKey: `${kind}:${link.id}:${who}:${istToday()}`,
  });
}
