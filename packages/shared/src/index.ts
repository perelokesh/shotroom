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

export const RAW_EXTENSIONS = ['cr2', 'cr3', 'nef', 'arw', 'dng', 'raf', 'orf', 'rw2'] as const;
export const JPEG_EXTENSIONS = ['jpg', 'jpeg'] as const;
export const HEIC_EXTENSIONS = ['heic', 'heif'] as const;

export type ImageKind = 'RAW' | 'JPEG' | 'HEIC';

/** Decides the kind of an uploaded file from its name. Returns null for unsupported files. */
export function imageKindFromFilename(filename: string): ImageKind | null {
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return null;
  const extension = filename.slice(dot + 1).toLowerCase();
  if ((RAW_EXTENSIONS as readonly string[]).includes(extension)) return 'RAW';
  if ((JPEG_EXTENSIONS as readonly string[]).includes(extension)) return 'JPEG';
  if ((HEIC_EXTENSIONS as readonly string[]).includes(extension)) return 'HEIC';
  return null;
}
