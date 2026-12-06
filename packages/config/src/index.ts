import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false'])
  .default('true')
  .transform((value) => value === 'true');

/**
 * Every environment variable the apps read, in one place.
 * A missing or malformed value stops the app at start-up with a clear message.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  API_HOST: z.string().min(1).default('0.0.0.0'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  WEB_ORIGIN: z.url(),

  DATABASE_URL: z
    .string()
    .refine((value) => /^postgres(ql)?:\/\//.test(value), 'must start with postgresql://'),

  S3_ENDPOINT: z.url(),
  S3_PUBLIC_ENDPOINT: z.url(),
  S3_REGION: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_BUCKET: z.string().min(3),
  S3_FORCE_PATH_STYLE: booleanString,

  /**
   * The most storage one studio may use, in GB (1000 MB each), counting originals and the photos in
   * Recently deleted. Keeps one account from filling the disk.
   */
  STUDIO_STORAGE_LIMIT_GB: z.coerce.number().positive().default(1000),

  /** Where account email (password reset, email confirmation) is sent. Mailpit in development. */
  SMTP_URL: z.string().min(1).default('smtp://localhost:1025'),
  MAIL_FROM: z.string().min(3).default('Shotroom <no-reply@shotroom.test>'),

  /** Signs login cookies. At least 32 random characters. Generate with: openssl rand -base64 32 */
  BETTER_AUTH_SECRET: z
    .string()
    .min(32, 'must be at least 32 characters (openssl rand -base64 32)'),
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment variables:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export function loadEnv(): Env {
  return parseEnv(process.env);
}
