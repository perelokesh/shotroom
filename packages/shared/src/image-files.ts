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
