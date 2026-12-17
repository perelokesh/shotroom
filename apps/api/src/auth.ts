import type { Db } from '@shotroom/db';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@shotroom/shared';
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import type { AuthPort } from './accounts';
import { accountMails, type Mailer } from './mail';

export interface AuthSettings {
  prisma: Db;
  /** At least 32 random characters. Signs the login cookies. */
  secret: string;
  /**
   * Where the web app runs (WEB_ORIGIN): the main address first, for example http://localhost:5173,
   * then any studio addresses such as https://*.shootroom.app.
   */
  webOrigins: readonly [string, ...string[]];
  mailer: Mailer;
  /** Where problems sending mail are written down. A mail that fails must not fail the request. */
  log: (message: string, error: unknown) => void;
}

/**
 * Login with email and password, using Better Auth.
 *
 * The browser talks to `<web origin>/api/auth/...`. The web server removes `/api`, so this server
 * sees `/auth/...` and puts `/api` back before handing the request over (see registerAccountRoutes).
 * `baseURL` is the address the browser sees, and Better Auth takes its route prefix from its path.
 * Cookies are therefore set for the web app's own address, not for the API's.
 */
export function createAuth(settings: AuthSettings) {
  const send = (mail: ReturnType<(typeof accountMails)[keyof typeof accountMails]>) => {
    // Not awaited: how long sending takes must not tell whether an account exists.
    void settings.mailer
      .send(mail)
      .catch((error: unknown) => settings.log('could not send mail', error));
    return Promise.resolve();
  };
  return betterAuth({
    secret: settings.secret,
    // Links in account emails lead to the main address.
    baseURL: `${settings.webOrigins[0]}/api/auth`,
    // Better Auth reads "https://*.shootroom.app" as any one studio's address.
    trustedOrigins: [...settings.webOrigins],
    database: prismaAdapter(settings.prisma, { provider: 'postgresql' }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      autoSignIn: true,
      // The link opens the API, which checks the token and sends the browser to /reset-password.
      sendResetPassword: ({ user, url }) => send(accountMails.resetPassword(user.email, url)),
      resetPasswordTokenExpiresIn: 60 * 60,
      // Every other login of the account ends when the password changes.
      revokeSessionsOnPasswordReset: true,
    },
    // Signing up does not wait for the email: the studio can start at once and confirm later.
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: ({ user, url }) => send(accountMails.verifyEmail(user.email, url)),
    },
    session: {
      expiresIn: 60 * 60 * 24 * 14, // stay signed in for 14 days
      updateAge: 60 * 60 * 24, // and refresh the cookie once a day
    },
    advanced: {
      // Our tables generate their own ids (uuid v7), so Better Auth should not invent them.
      database: { generateId: false },
      // One cookie per address: no Domain attribute, so a login on rao.shootroom.app is never sent
      // to another studio's address, nor to the main one. Galleries need no cookie at all.
      crossSubDomainCookies: { enabled: false },
    },
  });
}

export function toAuthPort(auth: ReturnType<typeof createAuth>): AuthPort {
  return {
    handler: (request) => auth.handler(request),
    getSession: async (headers) => {
      const session = await auth.api.getSession({ headers });
      if (!session) return null;
      return { userId: session.user.id, name: session.user.name, email: session.user.email };
    },
  };
}
