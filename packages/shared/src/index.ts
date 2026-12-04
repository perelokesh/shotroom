import { z } from 'zod';

/** What the studio chooses when uploading. The original is always kept. */
export const uploadPresetSchema = z.enum([
  'ORIGINAL_ONLY',
  'ORIGINAL_PLUS_JPEG',
  'ORIGINAL_PLUS_WEB',
]);
export type UploadPreset = z.infer<typeof uploadPresetSchema>;

/** What a client may download from a share link. */
export const downloadQualitySchema = z.enum(['ORIGINAL', 'JPEG_COPY', 'WEB_COPY']);
export type DownloadQuality = z.infer<typeof downloadQualitySchema>;

const checkSchema = z.object({
  ok: z.boolean(),
  error: z.string().optional(),
});

export const livenessSchema = z.object({ status: z.literal('ok') });
export type Liveness = z.infer<typeof livenessSchema>;

export const readinessSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  checks: z.object({
    database: checkSchema,
    storage: checkSchema,
  }),
});
export type Readiness = z.infer<typeof readinessSchema>;

export * from './image-files';
export * from './jobs';
export * from './uploads';
export * from './studios';
