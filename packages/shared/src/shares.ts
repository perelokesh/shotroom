import { z } from 'zod';
import { publicStudioSchema } from './studio-profile';

/** The most photos one share link may hold. A wedding is usually under 1,000 delivered photos. */
export const SHARE_MAX_PHOTOS = 2000;

/** How long a new link works, unless the studio chooses otherwise. */
export const SHARE_DEFAULT_EXPIRY_DAYS = 30;

/** Every quality, in the order a client sees them. */
export const DOWNLOAD_QUALITIES = ['ORIGINAL', 'JPEG_COPY', 'WEB_COPY'] as const;

/** What a client may download from a share link: the original, a full-size JPEG, or a web copy. */
export const downloadQualitySchema = z.enum(DOWNLOAD_QUALITIES);
export type DownloadQuality = z.infer<typeof downloadQualitySchema>;

export const createShareRequestSchema = z.object({
  /** The project the gallery belongs to. Every photo must be a photo of this project. */
  projectId: z.uuid(),
  name: z.string().trim().min(1).max(120),
  imageIds: z.array(z.string().uuid()).min(1).max(SHARE_MAX_PHOTOS),
  /** Null: the link does not expire. */
  expiresInDays: z.number().int().min(1).max(365).nullable(),
  /** Empty: the client can only look. */
  downloads: z.array(downloadQualitySchema).max(3),
});
export type CreateShareRequest = z.infer<typeof createShareRequestSchema>;

/** The link lengths a studio can choose, in days. Null in a request: no end date. */
export const SHARE_EXPIRY_CHOICES = [7, 30, 90] as const;

/**
 * Changes to a link that is still on. `expiresInDays` counts from now; null: no end date. A field
 * left out stays as it is; sending only the link's own project changes nothing. Turning a link off
 * is its own request and cannot be undone.
 */
export const updateShareRequestSchema = z.object({
  /**
   * The link's project. Always sent; a different one files the link under that project, which
   * every photo of the link must belong to.
   */
  projectId: z.uuid(),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
  downloads: z.array(downloadQualitySchema).max(3).optional(),
});
export type UpdateShareRequest = z.infer<typeof updateShareRequestSchema>;

/** One share link, as the studio sees it. `token` is the last part of the client's address. */
export const shareSummarySchema = z.object({
  id: z.string(),
  token: z.string(),
  name: z.string(),
  /** The project the gallery belongs to. */
  project: z.object({ id: z.string(), name: z.string() }),
  photoCount: z.number().int().nonnegative(),
  downloads: z.array(downloadQualitySchema),
  createdAt: z.string(),
  expiresAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  /** ACTIVE: clients can open it. EXPIRED or REVOKED: they see "no longer available". */
  state: z.enum(['ACTIVE', 'EXPIRED', 'REVOKED']),
  /** Hearts clients put on photos of this link, all visitors together. */
  likeCount: z.number().int().nonnegative(),
  /** Files clients downloaded through this link. */
  downloadCount: z.number().int().nonnegative(),
});
export type ShareSummary = z.infer<typeof shareSummarySchema>;

export const shareListResponseSchema = z.object({ items: z.array(shareSummarySchema) });
export type ShareListResponse = z.infer<typeof shareListResponseSchema>;

export const createShareResponseSchema = z.object({ share: shareSummarySchema });
export type CreateShareResponse = z.infer<typeof createShareResponseSchema>;

export const updateShareResponseSchema = z.object({ share: shareSummarySchema });
export type UpdateShareResponse = z.infer<typeof updateShareResponseSchema>;

/** One photo in a client gallery. Nothing about the studio's library beyond what the link shows. */
export const galleryPhotoSchema = z.object({
  id: z.string(),
  filename: z.string(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  thumbnailUrl: z.string(),
  previewUrl: z.string(),
  /** Pixel widths of the two files, so the browser can pick the one that is sharp enough. */
  /** The gallery's grid image, or null for a photo processed before grid images existed. */
  gridUrl: z.string().nullable(),
  thumbnailWidth: z.number().int().positive().nullable(),
  gridWidth: z.number().int().positive().nullable(),
  previewWidth: z.number().int().positive().nullable(),
  /** Whether this visitor (this browser) has liked the photo. */
  liked: z.boolean(),
});
export type GalleryPhoto = z.infer<typeof galleryPhotoSchema>;

export const galleryResponseSchema = z.object({
  name: z.string(),
  /** The studio's display name. Kept beside `studio` for pages written before profiles. */
  studioName: z.string(),
  /** The studio's name, tagline, logo and accent colour, as its galleries show them. */
  studio: publicStudioSchema,
  expiresAt: z.string().nullable(),
  downloads: z.array(downloadQualitySchema),
  photos: z.array(galleryPhotoSchema),
  /** The name this visitor gave the studio, or null when they have not given one yet. */
  visitorName: z.string().nullable(),
});
export type GalleryResponse = z.infer<typeof galleryResponseSchema>;

/**
 * The answer to a download request. READY: open `url` to save the file. PREPARING: the copy is being
 * made, ask again in a moment. A copy is made once and kept, so the next download is immediate.
 */
export const downloadResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('READY'), url: z.string(), filename: z.string() }),
  z.object({ status: z.literal('PREPARING') }),
]);
export type DownloadResponse = z.infer<typeof downloadResponseSchema>;

/**
 * Clients have no account. Their browser makes up a random id once and sends it in this header, so
 * their likes come back when they open the gallery again on the same device.
 */
export const VISITOR_HEADER = 'x-shotroom-visitor';

export const likeRequestSchema = z.object({ liked: z.boolean() });
export type LikeRequest = z.infer<typeof likeRequestSchema>;
export const likeResponseSchema = z.object({ liked: z.boolean() });
export type LikeResponse = z.infer<typeof likeResponseSchema>;

/**
 * A client tells the studio who they are, the first time they like or download (they may skip it).
 * The same email in two galleries of one studio is the same client.
 */
export const identifyRequestSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .pipe(z.email())
    .optional()
    .or(z.literal('').transform(() => undefined)),
});
export type IdentifyRequest = z.input<typeof identifyRequestSchema>;
export const identifyResponseSchema = z.object({ name: z.string() });
export type IdentifyResponse = z.infer<typeof identifyResponseSchema>;

/** One person's activity on one link. A visitor who gave no name shows as null. */
export const shareVisitorSchema = z.object({
  name: z.string().nullable(),
  email: z.string().nullable(),
  likedPhotos: z.array(z.object({ id: z.string(), filename: z.string() })),
  downloads: z.number().int().nonnegative(),
  lastActiveAt: z.string(),
});
export type ShareVisitor = z.infer<typeof shareVisitorSchema>;

export const shareActivityResponseSchema = z.object({ visitors: z.array(shareVisitorSchema) });
export type ShareActivityResponse = z.infer<typeof shareActivityResponseSchema>;

/** A client of the studio: contact, projects, and what they did across all its links. */
export const clientSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  projects: z.array(z.object({ id: z.string(), name: z.string() })),
  links: z.array(z.object({ id: z.string(), name: z.string() })),
  likes: z.number().int().nonnegative(),
  downloads: z.number().int().nonnegative(),
  firstSeenAt: z.string(),
});
export type ClientSummary = z.infer<typeof clientSummarySchema>;

export const clientListResponseSchema = z.object({ clients: z.array(clientSummarySchema) });
export type ClientListResponse = z.infer<typeof clientListResponseSchema>;
