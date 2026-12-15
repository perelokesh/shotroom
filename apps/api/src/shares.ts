import type { Db, ImageVersionKind } from '@shotroom/db';
import type { DownloadQuality } from '@shotroom/shared';

/** A share link as the database holds it. */
export interface ShareRow {
  id: string;
  name: string;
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
  expiresAt: Date | null;
  revokedAt: Date | null;
  downloads: DownloadQuality[];
  /**
   * The database's clock when the link was read. Expiry is judged against it, not the API's clock,
   * so every API instance agrees on the moment a link ends.
   */
  checkedAt: Date;
}

/** What a client may see through one link, before addresses are signed. */
export interface GalleryRow {
  name: string;
  studioName: string;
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
  links: { id: string; name: string }[];
  likes: number;
  downloads: number;
  firstSeenAt: Date;
}

/** Everything needed to hand out one file of a photo. */
export interface DownloadSource {
  imageId: string;
  filename: string;
  originalKey: string;
  /** False when the worker found no picture to work from (a RAW file with no preview inside). */
  canMakeCopies: boolean;
  copies: Partial<Record<'JPEG_COPY' | 'WEB_COPY', string>>;
}

export interface ShareRepo {
  /**
   * Creates a link with the studio's photos among `imageIds` that can be shared (uploaded, not
   * deleted), in the order given. Ids of other studios are ignored. Null when none can be shared.
   */
  create(input: {
    companyId: string;
    userId: string;
    name: string;
    imageIds: string[];
    expiresAt: Date | null;
    downloads: DownloadQuality[];
  }): Promise<ShareRow | null>;
  /** The studio's links, newest first. */
  list(companyId: string): Promise<ShareRow[]>;
  /** Turns a link off. False when the studio has no such link, or it was already off. */
  revoke(companyId: string, shareLinkId: string): Promise<boolean>;
  /**
   * Changes when a link ends and what clients may download. `expiresInDays` counts from the
   * database's clock; null means no end date; left out keeps the current one. Null when the studio
   * has no such link or it was turned off (a turned-off link stays off).
   */
  update(input: {
    companyId: string;
    shareLinkId: string;
    expiresInDays?: number | null;
    downloads?: DownloadQuality[];
  }): Promise<ShareRow | null>;
  /** A link's state and what it allows, or null when it does not exist (or its studio was removed). */
  findLink(shareLinkId: string): Promise<LinkRow | null>;
  /**
   * The only way a client reaches photos. Shows a photo only when it is in this link, belongs to the
   * link's studio, is not deleted, and has its preview and thumbnail. Expiry is the caller's check.
   */
  gallery(shareLinkId: string, visitorId: string | null): Promise<GalleryRow | null>;
  /**
   * Puts or takes away one visitor's heart on one photo of a link. False when the photo is not
   * visible through that link (the same rules as `gallery`).
   */
  setLike(input: {
    shareLinkId: string;
    imageId: string;
    visitorId: string;
    liked: boolean;
  }): Promise<boolean>;
  /** One photo for a client download, under exactly the same rules as `gallery`. */
  findSharedImage(shareLinkId: string, imageId: string): Promise<DownloadSource | null>;
  /** One photo of the studio's own library, for the studio's own download. */
  findStudioImage(companyId: string, imageId: string): Promise<DownloadSource | null>;
  /**
   * Links a visitor of a link to a client of the link's studio: the client with this email when
   * there is one, otherwise a new client. Giving a name again renames that visitor's client.
   */
  identify(input: {
    shareLinkId: string;
    visitorId: string;
    name: string;
    email?: string;
  }): Promise<void>;
  /** Notes one file a client downloaded. */
  recordDownload(input: {
    shareLinkId: string;
    imageId: string;
    quality: DownloadQuality;
    visitorId: string | null;
  }): Promise<void>;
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
  downloads: true,
  createdAt: true,
  expiresAt: true,
  revokedAt: true,
  _count: { select: { images: true, likes: true, downloadEvents: true } },
} as const;

function toShareRow(link: {
  id: string;
  name: string;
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
  return {
    async create({ companyId, userId, name, imageIds, expiresAt, downloads }) {
      return prisma.$transaction(async (tx) => {
        const found = await tx.image.findMany({
          where: { id: { in: imageIds }, ...visibleImage(companyId) },
          select: { id: true },
        });
        const usable = new Set(found.map((image) => image.id));
        const ordered = [...new Set(imageIds)].filter((id) => usable.has(id));
        if (ordered.length === 0) return null;
        const link = await tx.shareLink.create({
          data: {
            companyId,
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
        return toShareRow(link);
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

    async revoke(companyId, shareLinkId) {
      const result = await prisma.shareLink.updateMany({
        where: { id: shareLinkId, companyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return result.count > 0;
    },

    async update({ companyId, shareLinkId, expiresInDays, downloads }) {
      const data: { expiresAt?: Date | null; downloads?: DownloadQuality[] } = {};
      if (downloads !== undefined) data.downloads = downloads;
      if (expiresInDays !== undefined) {
        data.expiresAt = expiresInDays === null ? null : await databaseNow(prisma, expiresInDays);
      }
      // Scoped to the studio and to links still on, in the same statement as the change.
      const result = await prisma.shareLink.updateMany({
        where: { id: shareLinkId, companyId, revokedAt: null },
        data,
      });
      if (result.count === 0) return null;
      const link = await prisma.shareLink.findFirst({
        where: { id: shareLinkId, companyId },
        select: SHARE_SELECT,
      });
      return link ? toShareRow(link) : null;
    },

    async findLink(shareLinkId) {
      const [link, checkedAt] = await Promise.all([
        prisma.shareLink.findUnique({
          where: { id: shareLinkId },
          select: {
            expiresAt: true,
            revokedAt: true,
            downloads: true,
            company: { select: { deletedAt: true } },
          },
        }),
        databaseNow(prisma),
      ]);
      if (!link || link.company.deletedAt) return null;
      return {
        expiresAt: link.expiresAt,
        revokedAt: link.revokedAt,
        downloads: link.downloads,
        checkedAt,
      };
    },

    async gallery(shareLinkId, visitorId) {
      const link = await prisma.shareLink.findUnique({
        where: { id: shareLinkId },
        include: { company: { select: { name: true, deletedAt: true } } },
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
                where: { shareLinkId, visitorId },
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
      return {
        name: link.name,
        studioName: link.company.name,
        expiresAt: link.expiresAt,
        revokedAt: link.revokedAt,
        downloads: link.downloads,
        photos,
        visitorName: visitor?.client.name ?? null,
      };
    },

    async setLike({ shareLinkId, imageId, visitorId, liked }) {
      const entry = await prisma.shareLinkImage.findUnique({
        where: { shareLinkId_imageId: { shareLinkId, imageId } },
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
          where: id,
          create: { shareLinkId, imageId, visitorId, companyId: entry.companyId },
          update: {},
        });
      } else {
        await prisma.shareLike.deleteMany({ where: { shareLinkId, imageId, visitorId } });
      }
      return true;
    },

    async findSharedImage(shareLinkId, imageId) {
      const entry = await prisma.shareLinkImage.findUnique({
        where: { shareLinkId_imageId: { shareLinkId, imageId } },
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
        select: { id: true, originalFilename: true, ...SOURCE_VERSIONS },
      });
      return image ? toSource(image) : null;
    },
    async identify({ shareLinkId, visitorId, name, email }) {
      const link = await prisma.shareLink.findUnique({
        where: { id: shareLinkId },
        select: { companyId: true },
      });
      if (!link) return;
      const { companyId } = link;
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
          await tx.client.update({ where: { id: clientId }, data: { name } });
        } else if (current && (!email || !current.client.email)) {
          // The same browser corrects its name, or adds an email for the first time.
          clientId = current.client.id;
          await tx.client.update({ where: { id: clientId }, data: { name, email } });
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

    async recordDownload({ shareLinkId, imageId, quality, visitorId }) {
      const link = await prisma.shareLink.findUnique({
        where: { id: shareLinkId },
        select: { companyId: true },
      });
      if (!link) return;
      await prisma.downloadEvent.create({
        data: { companyId: link.companyId, shareLinkId, imageId, quality, visitorId },
      });
    },

    async activity(companyId, shareLinkId) {
      const link = await prisma.shareLink.findFirst({
        where: { id: shareLinkId, companyId },
        select: { id: true },
      });
      if (!link) return null;
      const [likes, downloads] = await Promise.all([
        prisma.shareLike.findMany({
          where: { shareLinkId, image: { deletedAt: null } },
          select: {
            visitorId: true,
            createdAt: true,
            image: { select: { id: true, originalFilename: true } },
          },
          orderBy: { createdAt: 'asc' },
        }),
        prisma.downloadEvent.findMany({
          where: { shareLinkId },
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
        where: { companyId },
        orderBy: { createdAt: 'desc' },
        take: 1000,
        select: {
          id: true,
          name: true,
          email: true,
          createdAt: true,
          visitors: { select: { visitorId: true } },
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
          links: [...links.values()],
          likes: myLikes.length,
          downloads: myDownloads.length,
          firstSeenAt: client.createdAt,
        };
      });
    },
  };
}
