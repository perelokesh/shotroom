// The file extensions Shotroom knows. Which of them can be uploaded, and as what kind, is decided in
// uploads.ts (`uploadKindFromFilename`), the one place for that rule.
export const RAW_EXTENSIONS = ['cr2', 'cr3', 'nef', 'arw', 'dng', 'raf', 'orf', 'rw2'] as const;
export const JPEG_EXTENSIONS = ['jpg', 'jpeg'] as const;
export const HEIC_EXTENSIONS = ['heic', 'heif'] as const;
