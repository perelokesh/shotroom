import { randomUUID } from 'node:crypto';
import type { Db } from '@shotroom/db';
import {
  ACCENT_MIN_CONTRAST,
  brandPrefix,
  contrastWithWhite,
  finishLogoRequestSchema,
  formatRatio,
  logoUploadRequestSchema,
  LOGO_MAX_BYTES,
  updateStudioProfileRequestSchema,
  type LogoUploadResponse,
  type PublicStudio,
  type StudioProfile,
  type StudioProfileResponse,
} from '@shotroom/shared';
import type { UploadStorage } from '@shotroom/storage';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { MemberGuard } from './accounts';
import { fail } from './http';
import type { JobQueue } from './jobs';

/** A profile as the database holds it: the logo is a storage key. */
export interface ProfileRow {
  slug: string;
  displayName: string;
  tagline: string | null;
  accentColor: string | null;
  /** The logo's colour, darkened for white text. Used while accentColor is null. */
  suggestedAccent: string | null;
  logoKey: string | null;
  logoUploadKey: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  website: string | null;
}

export type ProfileChange = Partial<
  Pick<
    ProfileRow,
    'displayName' | 'tagline' | 'accentColor' | 'contactEmail' | 'contactPhone' | 'website'
  >
> & { removeLogo?: true };

export interface StudioProfileRepo {
  /** The studio's profile. Null only when the studio is gone. */
  get(companyId: string): Promise<ProfileRow | null>;
  /** Changes the profile; returns it as it is now. */
  update(companyId: string, change: ProfileChange): Promise<ProfileRow | null>;
  /** Notes a logo the browser uploaded, until the worker has resized it. */
  setLogoUpload(companyId: string, uploadKey: string): Promise<void>;
  /**
   * A live studio by its address, for galleries opened at {slug}.<domain> or /g/{slug}. Null when
   * there is no such studio, or it was deleted.
   */
  findBySlug(slug: string): Promise<ProfileRow | null>;
}

const PROFILE_SELECT = {
  displayName: true,
  tagline: true,
  accentColor: true,
  suggestedAccent: true,
  logoKey: true,
  logoUploadKey: true,
  contactEmail: true,
  contactPhone: true,
  website: true,
} as const;

export function createPrismaStudioProfileRepo(prisma: Db): StudioProfileRepo {
  async function get(companyId: string): Promise<ProfileRow | null> {
    const company = await prisma.company.findFirst({
      where: { id: companyId },
      select: { name: true, slug: true },
    });
    if (!company) return null;
    const profile = await prisma.studioProfile.findUnique({
      where: { companyId },
      select: PROFILE_SELECT,
    });
    return {
      slug: company.slug,
      ...(profile ?? {
        // Studios made before profiles and not yet backfilled: their name, nothing else.
        displayName: company.name,
        tagline: null,
        accentColor: null,
        suggestedAccent: null,
        logoKey: null,
        logoUploadKey: null,
        contactEmail: null,
        contactPhone: null,
        website: null,
      }),
    };
  }

  return {
    get,

    async update(companyId, { removeLogo, ...change }) {
      const current = await get(companyId);
      if (!current) return null;
      // The suggestion came from the logo, so it goes with it.
      const data = {
        ...change,
        ...(removeLogo ? { logoKey: null, logoUploadKey: null, suggestedAccent: null } : {}),
      };
      await prisma.studioProfile.upsert({
        where: { companyId },
        create: { companyId, displayName: current.displayName, ...data },
        update: data,
      });
      return get(companyId);
    },

    async setLogoUpload(companyId, uploadKey) {
      const current = await get(companyId);
      if (!current) return;
      await prisma.studioProfile.upsert({
        where: { companyId },
        create: { companyId, displayName: current.displayName, logoUploadKey: uploadKey },
        update: { logoUploadKey: uploadKey },
      });
    },

    async findBySlug(slug) {
      // Company is the studio itself, not a studio's row, so this read needs no scope.
      const company = await prisma.company.findFirst({ where: { slug }, select: { id: true } });
      return company ? get(company.id) : null;
    },
  };
}

export interface StudioProfileDeps {
  repo: StudioProfileRepo;
  storage: Pick<UploadStorage, 'signDownload' | 'signPut' | 'size'>;
  jobs: Pick<JobQueue, 'processLogo'>;
}

/** The accent clients see: the owner's choice, or else the colour suggested from the logo. */
export function effectiveAccent(row: {
  accentColor: string | null;
  suggestedAccent?: string | null;
}): string | null {
  return row.accentColor ?? row.suggestedAccent ?? null;
}

/** The studio as clients see it, with the logo address signed. */
export async function toPublicStudio(
  row: Pick<ProfileRow, 'slug' | 'displayName' | 'tagline' | 'accentColor' | 'logoKey'> & {
    suggestedAccent?: string | null;
  },
  storage: Pick<UploadStorage, 'signDownload'>,
): Promise<PublicStudio> {
  return {
    slug: row.slug,
    displayName: row.displayName,
    tagline: row.tagline,
    accentColor: effectiveAccent(row),
    logoUrl: row.logoKey ? await storage.signDownload(row.logoKey) : null,
  };
}

async function toProfile(row: ProfileRow, deps: StudioProfileDeps): Promise<StudioProfile> {
  return {
    ...(await toPublicStudio(row, deps.storage)),
    // The settings screen shows the owner's choice and the suggestion apart.
    accentColor: row.accentColor,
    suggestedAccent: row.suggestedAccent,
    contactEmail: row.contactEmail,
    contactPhone: row.contactPhone,
    website: row.website,
    logoProcessing: row.logoUploadKey !== null,
  };
}

const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as const;

/**
 * GET /studio/profile for every member; PATCH /studio/profile and the logo upload for the owner.
 */
export function registerStudioProfileRoutes(
  app: FastifyInstance,
  deps: StudioProfileDeps,
  member: MemberGuard,
  owner: MemberGuard,
) {
  app.get(
    '/studio/profile',
    async (request, reply): Promise<StudioProfileResponse | FastifyReply> => {
      const who = await member(request, reply);
      if (!who) return reply;
      const row = await deps.repo.get(who.companyId);
      if (!row) return fail(reply, 404, 'Studio not found.');
      return { profile: await toProfile(row, deps) };
    },
  );

  app.patch(
    '/studio/profile',
    async (request, reply): Promise<StudioProfileResponse | FastifyReply> => {
      const who = await owner(request, reply);
      if (!who) return reply;
      const body = updateStudioProfileRequestSchema.safeParse(request.body);
      if (!body.success) {
        return fail(
          reply,
          400,
          'Check the studio details: a name of 2 to 80 characters, a colour like #1F6FEB, a valid email and a web address starting with https://.',
        );
      }
      const { accentColor } = body.data;
      if (accentColor) {
        const ratio = contrastWithWhite(accentColor);
        if (ratio < ACCENT_MIN_CONTRAST) {
          const shown = formatRatio(ratio);
          return reply.code(400).send({
            error: `White text on ${accentColor} has a contrast of ${shown.toFixed(2)}:1. Buttons need at least ${ACCENT_MIN_CONTRAST}:1 to be readable: choose a darker colour.`,
            ratio: shown,
          });
        }
      }
      const row = await deps.repo.update(who.companyId, {
        ...body.data,
        ...(accentColor ? { accentColor: accentColor.toUpperCase() } : {}),
      });
      if (!row) return fail(reply, 404, 'Studio not found.');
      return { profile: await toProfile(row, deps) };
    },
  );

  // A logo is uploaded in three steps: ask for an address, PUT the file there, then say it is done.
  app.post('/studio/logo', async (request, reply): Promise<LogoUploadResponse | FastifyReply> => {
    const who = await owner(request, reply);
    if (!who) return reply;
    const body = logoUploadRequestSchema.safeParse(request.body);
    if (!body.success) {
      return fail(reply, 400, 'Choose a PNG, JPEG or WebP logo of at most 2 MB.');
    }
    const { contentType, bytes } = body.data;
    const key = `${brandPrefix(who.companyId)}upload-${randomUUID()}.${EXTENSIONS[contentType]}`;
    return {
      url: await deps.storage.signPut(key, contentType, bytes),
      key,
      headers: { 'content-type': contentType },
    };
  });

  app.post('/studio/logo/finish', async (request, reply) => {
    const who = await owner(request, reply);
    if (!who) return reply;
    const body = finishLogoRequestSchema.safeParse(request.body);
    // Only an upload address this studio was given: never another studio's files, nor a made-up path.
    const prefix = `${brandPrefix(who.companyId)}upload-`;
    if (!body.success || !body.data.key.startsWith(prefix) || body.data.key.includes('..')) {
      return fail(reply, 400, 'Upload the logo again.');
    }
    const { key } = body.data;
    const size = await deps.storage.size(key);
    if (size === null) return fail(reply, 400, 'The logo did not arrive. Upload it again.');
    if (size > LOGO_MAX_BYTES) return fail(reply, 400, 'The logo is larger than 2 MB.');
    await deps.repo.setLogoUpload(who.companyId, key);
    await deps.jobs.processLogo(who.companyId, key);
    const row = await deps.repo.get(who.companyId);
    if (!row) return fail(reply, 404, 'Studio not found.');
    return reply.code(202).send({ profile: await toProfile(row, deps) });
  });
}
