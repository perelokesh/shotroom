import { z } from 'zod';
import { slugSchema } from './studio-profile';

/** Shortest password accepted when signing up. Longer is better; this is the floor. */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export const studioRoleSchema = z.enum(['OWNER', 'MEMBER']);

export const studioSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: studioRoleSchema,
  slug: z.string(),
  /** The profile's display name, logo and accent, for the admin header and the browser title. */
  displayName: z.string(),
  logoUrl: z.string().nullable(),
  accentColor: z.string().nullable(),
});
export type Studio = z.infer<typeof studioSchema>;

export const createStudioRequestSchema = z.object({
  name: z.string().trim().min(2).max(80),
  /**
   * The studio's web address: {slug}.<platform domain> and /g/{slug}. Left out, it is made from the
   * name. A reserved or taken address is refused when asked for by name.
   */
  slug: slugSchema.optional(),
});
export type CreateStudioRequest = z.infer<typeof createStudioRequestSchema>;

export const createStudioResponseSchema = z.object({ studio: studioSchema });
export type CreateStudioResponse = z.infer<typeof createStudioResponseSchema>;

/** Who is signed in and which studio they work in. `studio` is null until they create one. */
export const meResponseSchema = z.object({
  user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
  studio: studioSchema.nullable(),
});
export type MeResponse = z.infer<typeof meResponseSchema>;
