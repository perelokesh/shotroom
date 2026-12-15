import { isIP } from 'node:net';
import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false'])
  .default('true')
  .transform((value) => value === 'true');

/** "true" or "false", false when unset. */
const offUnlessTrue = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

/** An IP address, or a range of them such as 10.0.0.0/8. */
function isAddressOrRange(value: string): boolean {
  const [address = '', bits, ...rest] = value.split('/');
  const version = isIP(address);
  if (version === 0 || rest.length > 0) return false;
  if (bits === undefined) return true;
  // A range of 0 bits is every address there is: that is what "true" is for.
  return /^\d{1,3}$/.test(bits) && Number(bits) >= 1 && Number(bits) <= (version === 4 ? 32 : 128);
}

/** "true", "false", or a comma-separated list. Empty means unset, so the default applies. */
const trustProxy = z
  .string()
  .optional()
  .transform((value, context): boolean | string[] | undefined => {
    const text = value?.trim() ?? '';
    if (text === '') return undefined;
    if (text === 'true') return true;
    if (text === 'false') return false;
    const addresses = text.split(',').map((address) => address.trim());
    if (addresses.every(isAddressOrRange)) return addresses;
    context.addIssue({
      code: 'custom',
      message: 'must be true, false, or a comma-separated list of IP addresses or CIDR ranges',
    });
    return z.NEVER;
  });

/**
 * Every environment variable the apps read, in one place.
 * A missing or malformed value stops the app at start-up with a clear message.
 */
const variables = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  API_HOST: z.string().min(1).default('0.0.0.0'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  WEB_ORIGIN: z.url(),

  /**
   * Whose X-Forwarded-For header to believe when working out a visitor's address (used for rate
   * limits). Behind a proxy without this, every visitor has the proxy's address and shares one limit.
   * `true` believes anyone, so it is only safe when nobody can reach the API around the proxy and
   * the proxy replaces the header. A list of the proxy's addresses is stricter.
   * Default: true in production, false elsewhere.
   */
  TRUST_PROXY: trustProxy,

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

  /**
   * Signs the addresses of client galleries. Its own secret, so changing the login secret does not
   * turn off every link, and a leak of one does not give away the other. Changing it turns off every
   * link made so far. Generate with: openssl rand -base64 32
   */
  SHARE_TOKEN_SECRET: z
    .string()
    .min(32, 'must be at least 32 characters (openssl rand -base64 32)'),

  /**
   * Whether clients pay for downloads. Payments are not built yet, so downloads from share links are
   * free and only allowed outside production, and the API refuses to start in production with this
   * off. See apps/api/src/download-policy.ts. Default: false.
   */
  PAYMENTS_ENABLED: offUnlessTrue,
});

export const envSchema = variables
  .refine((env) => env.SHARE_TOKEN_SECRET !== env.BETTER_AUTH_SECRET, {
    path: ['SHARE_TOKEN_SECRET'],
    message: 'must be different from BETTER_AUTH_SECRET',
  })
  .transform((env) => ({
    ...env,
    TRUST_PROXY: env.TRUST_PROXY ?? env.NODE_ENV === 'production',
  }));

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
