# 14. Studio identity and tenancy

Date: 2026-12-17. Status: accepted.

## Context

The platform hosts many studios. A studio's clients should see that studio, not the platform: its
name, logo and colour, on a web address of its own. Every row a studio owns carries `companyId`,
but until now nothing stopped a query from leaving it out, so one forgotten `where` could show one
studio's photos to another. The roadmap this stage was written from was not in the repository, so
the profile fields, the cookie rules and the reserved addresses below were decided here.

## Decision

**One product name.** `PRODUCT_NAME` in `packages/shared/src/brand.ts` names the product everywhere:
the web app, the landing page (through `%VITE_PRODUCT_NAME%`, set in each `vite.config.ts`) and
email. It is `Shootroom` as the stage asked. The spelling is an open question for the owner. Until
they confirm, it stays in that one constant, so changing it is a one-line change. Package names,
storage keys and the `x-shotroom-visitor` header keep the old spelling: they are not shown to anyone.

**A profile per studio.** `StudioProfile` (one per `Company`, keyed by `companyId`) holds
`displayName`, `tagline`, `accentColor`, `logoKey`, `logoUploadKey` (an upload being resized),
`contactEmail`, `contactPhone` and `website`. The migration made one for every existing company,
with `displayName` copied from `Company.name` and `contactEmail` copied from the owner's email.
`Company.slug` is the studio's address. Sign-up takes an optional slug: 3 to 40 characters of
letters, digits and single hyphens, never one on `RESERVED_SLUGS` in
`packages/shared/src/studio-profile.ts` (400), never a taken one (409). Without a slug, one is made
from the name, with a short random suffix when the plain one is reserved or too short.

**Profile routes.** `GET /studio/profile` is for any member. `PATCH /studio/profile` is for the
owner only, through `ownerOnly`. The accent must be `#rrggbb` and have at least 4.5:1 contrast with
white (WCAG AA). Otherwise the answer is 400 with `ratio`, rounded down so a refused colour never
looks like it passed. The logo goes straight to storage: `POST /studio/logo` signs a PUT under
`brand/{companyId}/` (PNG, JPEG or WebP, at most 2 MB, with type and length signed). Then
`POST /studio/logo/finish` checks the key and the stored size and queues `process-logo`. The worker
resizes the logo to fit 512 px as WebP and sets `logoKey`, but only while that upload is still the
newest one. The accent is used for buttons and links on galleries and nowhere else.

**An accent suggested from the logo.** When the worker resizes a logo, it also picks the logo's main
colour. Near-white, near-black, grey and see-through pixels are skipped, and vivid pixels count
more. If white text on that colour falls below 4.5:1, the worker darkens it (same hue and
saturation, lower lightness) just until it passes. The result goes in `suggestedAccent`, or null for
a logo with no colour of its own. Clients see the owner's `accentColor`, or else `suggestedAccent`.
Settings shows the suggestion apart from the owner's choice, with a button to use it. Removing the
logo clears it. A suggestion and not an automatic choice, because many logos are black or white,
use a brand yellow that would fail the contrast rule, or are not the colour a studio wants on its
buttons.

**Addresses.** `WEB_ORIGIN` is a comma-separated list. Its first entry is the main address. Later
entries may be one-label wildcards such as `https://*.shootroom.app` (locally
`http://*.localhost:5173`, which browsers send to this computer). Public gallery routes answer under
`/public/...` and `/public/g/{slug}/...`. The studio comes from the path, or from the `Host` header
when it matches a wildcard origin. If it is not the link's studio, the answer is 404, so a link
opened under another studio's address does not exist. The web app serves `/s/{token}` on a studio
host and `/g/{slug}/s/{token}` anywhere. The Vite proxy keeps the `Host` header.

**Cookies.** Login cookies stay host-only: Better Auth's cross-subdomain cookies are off. A session
made on the main address is not sent to studio addresses, and a studio address cannot set a cookie
for the main one. Better Auth trusts every listed origin, wildcards included. Galleries use no
cookies (the visitor id is in `localStorage`, which is per origin anyway). Bucket CORS allows only
the main address, because uploads happen only in the admin app.

**Tenant guard.** `withTenancy` in `packages/db/src/soft-delete.ts` wraps every Prisma client. Each
find, count, aggregate, groupBy, update, delete and upsert on a model with `companyId` throws
`TenantScopeError` unless its `where` names a `companyId`. That can be at the top level, inside
`AND`, or in a compound key. The value can be a string, `{ equals }` or a non-empty `{ in }`. `OR`,
`NOT` and `{ not }` do not count. Creates are not checked: they must set `companyId` anyway, and
the database refuses them without it. `$unscoped(reason)` turns the guard off for one client, and
the reason is required. It is used in exactly these places:

- finding the studio of a signed-in user (`accounts.ts`), and a gallery link by its token
  (`shares.ts`): this is how tenancy is resolved;
- the worker's sweeps across every studio: uploaded photos that never got a job, unfinished
  uploads, and the purge of photos deleted long ago. Each row they find is then changed by a query
  scoped to that row's own `companyId`;
- the verify scripts, which inspect rows from outside the API.

**Worker jobs.** Every job payload carries `companyId` (`process-image`, `make-copy`,
`process-logo`). Each handler loads its rows with it, and every log line has `companyId` next to
the photo id. A job queued before this change has no `companyId`: it is dropped with a log line, and
the sweep queues that photo again within a minute.

**Studio email.** Mail sent for a studio goes out as `{displayName} via Shootroom` from the
platform's own address (so it passes the platform's mail checks), with replies going to the
studio's contact email. `MAIL_FROM` now gives only the address; the code sets the name. No studio
email is sent yet; `studioMails` in `apps/api/src/mail.ts` is where it goes.

## Consequences

- A query that forgets its studio fails loudly in tests and in development, instead of returning
  another studio's rows. A new cross-studio query has to say why with `$unscoped(reason)`, and
  review can look for that word.
- Production needs DNS and TLS for `*.shootroom.app` before studio hosts work. Until then the
  `/g/{slug}` path works everywhere.
- Share links still use the main address (`/s/{token}`). Sending them under the studio's address
  is a later change, once studio hosts are live.
- Renaming the product is one line, once the owner confirms the spelling.
