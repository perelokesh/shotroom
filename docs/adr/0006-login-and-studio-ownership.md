# 6. Login with Better Auth, and every upload belongs to a studio

Date: 2026-12-04. Status: accepted.

## Context

Until now the upload routes acted for "the oldest studio in the database". That was only acceptable on one developer's computer. Before anything is deployed, every request must come from a known person, and a person must only ever reach the photos of their own studio.

## Decision

- **Login uses Better Auth with email and password.** It runs inside the API (`apps/api/src/auth.ts`) and stores users, sessions and accounts in our own PostgreSQL through Prisma. Passwords are 10 to 128 characters.
- **A login lasts 14 days** and is refreshed once a day while the person is active. The browser keeps it in a cookie that scripts cannot read (`HttpOnly`) and that is not sent from other websites' forms (`SameSite=Lax`). In production the cookie must also be `Secure`.
- **Login goes through the web app's own address.** The browser calls `/api/auth/...` on the same origin as the page, and the Vite proxy (later the production proxy) forwards it to the API. The cookie therefore belongs to one address and needs no cross-site settings. Better Auth takes its route prefix from the path in its base address, so the base address is `WEB_ORIGIN/api/auth`, and the API re-adds the `/api` that the proxy removes.
- **Better Auth only accepts requests from `WEB_ORIGIN`.** Sign-in from any other website is refused with 403.
- **A person belongs to a studio through a `Membership`** (`OWNER` or `MEMBER`). The first sign-up creates the account; the person then names their studio and becomes its owner. A person has one studio for now (the database already allows more; the API does not).
- **Every upload route resolves the studio from the signed-in person**, never from the request. No login gives 401. A login without a studio gives 403. Another studio's image ids give 404, the same answer as for an id that does not exist, so ids cannot be probed.
- **Creating a studio locks the user's row first**, so two clicks at the same moment create one studio, not two.
- **The browser talks to login with plain `fetch`.** The Better Auth client library is not added; four small calls do not need it.
- **`BETTER_AUTH_SECRET` is required** (at least 32 characters). The API refuses to start without it. Each environment gets its own secret.

## Consequences

- The "oldest studio" shortcut is gone. `db:seed` is no longer part of setup.
- Photos uploaded before this stage belong to the old "Demo Studio", which has no members. They are not reachable and can be deleted with `pnpm services:reset`.
- **Anyone can create an account.** That is fine on a developer's computer. Before launch, sign-up becomes invite-only or gets a limit.
- **There is no email verification and no password reset yet.** Both need an email provider, which comes with the sharing stage. Until then a forgotten password means a manual reset in the database.
- **There is no rate limit on login attempts yet.** It comes in the hardening stage, together with the `Secure` cookie check for production.
- Inviting a second person into a studio is not built. The `Membership` table is ready for it.
- Changing `BETTER_AUTH_SECRET` signs everyone out.
