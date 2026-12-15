# 13. Changing links, expiry by the database clock, and a download policy

Date: 2026-12-15. Status: accepted. Extends ADR 0010.

## Context

A studio could choose a link's end date and download sizes only when making it, and could not undo a mistake except by making a new link. Expiry was judged by each API instance's own clock, so two instances could disagree about the moment a link ends. And nothing stood between a client and a free download, which must change before payments, and before any production launch.

## Decision

- **A link that is still on can be changed** (`PATCH /shares/:id`, owner only): its end date (7, 30 or 90 days from now, or none) and its download sizes. An ended link can be given a new end date, which opens it again. A turned-off link stays off; making a new link is the way back. The Links page has Change and, for an ended link, Open again.
- **Expiry is judged by the database's clock.** `findLink` reads `now()` with the link, and every client route goes through `openLink`. A new end date from Change also counts from the database's clock. An ended or turned-off link answers 410 with "This link is no longer available."; an unknown token answers 404. 410 is kept (not 404) so the gallery can say the link has closed rather than that it never existed.
- **`DownloadPolicy.canDownload(link, image, visitor)` runs before any storage address is signed** for a client download (`apps/api/src/download-policy.ts`). The default allows a download only when `PAYMENTS_ENABLED=false` and `NODE_ENV` is not production. The API refuses to start with `NODE_ENV=production` and `PAYMENTS_ENABLED=false`.

## Consequences

- Until payments are built, client downloads cannot run in production at all: with payments off the API does not start, and with them on the default policy refuses every download. That is the intent; payments will be another `DownloadPolicy`.
- The studio's own downloads (`/images/:id/download`) do not go through the policy.
- `apps/api/scripts/end-share-link.ts` ends a link by the database clock, for the end-to-end test. It refuses to run with `NODE_ENV=production`.
