// The file extensions the product takes: RAW and JPEG, as cameras save them (ADR 0019). Which kind
// each one is, is decided in uploads.ts (`uploadKindFromFilename`), the one place for that rule.
export const RAW_EXTENSIONS = ['cr2', 'cr3', 'nef', 'arw', 'dng', 'raf', 'orf', 'rw2'] as const;
export const JPEG_EXTENSIONS = ['jpg', 'jpeg'] as const;

/**
 * Phone picture formats that are refused with their own sentence (ADR 0019): a person who sends one
 * is told how to get a file that works, not just that the type is wrong.
 */
export const PHONE_FORMAT_EXTENSIONS = ['heic', 'heif'] as const;
export const PHONE_FORMAT_REFUSAL = 'Set your camera to save JPEG or RAW, then upload again.';
