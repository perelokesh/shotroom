import type { Env } from '@shotroom/config';
import type { DownloadQuality } from '@shotroom/shared';
import type { DownloadSource, LinkRow } from './shares';

/** The answer to "may this visitor download this photo through this link?". */
export type DownloadDecision = { allowed: true } | { allowed: false; reason: string };

/** Who is asking: the random id their browser keeps (null when it sent none) and the size wanted. */
export interface DownloadVisitor {
  visitorId: string | null;
  quality: DownloadQuality;
}

/**
 * Decides whether a client may have a file, before any storage address is signed. Payments will be
 * one implementation of this; for now there is only the one below.
 */
export interface DownloadPolicy {
  canDownload(
    link: LinkRow,
    image: DownloadSource,
    visitor: DownloadVisitor,
  ): DownloadDecision | Promise<DownloadDecision>;
}

export const PAYMENTS_NOT_BUILT =
  'Downloads are not available yet: paying for them is not built. Set PAYMENTS_ENABLED=false.';
export const FREE_DOWNLOADS_ONLY_OUTSIDE_PRODUCTION =
  'Downloads are not available on this site yet.';

/**
 * Until payments exist: free downloads, only outside production, and only when payments are off.
 * Which sizes a link allows is checked before this, by the route.
 */
export function defaultDownloadPolicy(
  env: Pick<Env, 'NODE_ENV' | 'PAYMENTS_ENABLED'>,
): DownloadPolicy {
  return {
    canDownload() {
      if (env.PAYMENTS_ENABLED) return { allowed: false, reason: PAYMENTS_NOT_BUILT };
      if (env.NODE_ENV === 'production') {
        return { allowed: false, reason: FREE_DOWNLOADS_ONLY_OUTSIDE_PRODUCTION };
      }
      return { allowed: true };
    },
  };
}

/**
 * Throws, with a message saying what to do, when the API must not start: in production without
 * payments, every client download would be free. Called once at start-up.
 */
export function assertDownloadsCanStart(env: Pick<Env, 'NODE_ENV' | 'PAYMENTS_ENABLED'>): void {
  if (env.NODE_ENV === 'production' && !env.PAYMENTS_ENABLED) {
    throw new Error(
      'Refusing to start: NODE_ENV=production with PAYMENTS_ENABLED=false would hand out free downloads. ' +
        'Payments are not built yet, so share link downloads cannot run in production.',
    );
  }
}
