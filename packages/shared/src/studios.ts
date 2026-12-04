import { z } from 'zod';

/** Shortest password accepted when signing up. Longer is better; this is the floor. */
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export const studioRoleSchema = z.enum(['OWNER', 'MEMBER']);

export const studioSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: studioRoleSchema,
});
export type Studio = z.infer<typeof studioSchema>;

export const createStudioRequestSchema = z.object({
  name: z.string().trim().min(2).max(80),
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
