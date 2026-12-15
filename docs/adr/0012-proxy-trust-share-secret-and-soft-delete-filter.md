# 12. Proxy trust, a secret for share links, and a soft-delete filter

Date: 2026-12-12. Status: accepted. Replaces the part of ADR 0010 that derives share link tokens from `BETTER_AUTH_SECRET`.

## Context

Three weak spots in the foundations. Behind a proxy the API saw the proxy's address for every visitor, so all clients would share one rate limit. One secret signed both logins and gallery links, so it could not be changed for one without breaking the other. And every query had to remember `deletedAt: null`; one that forgot would show a deleted photo.

## Decision

- **`TRUST_PROXY` says whose `X-Forwarded-For` to believe**: `false`, `true`, or a list of addresses and CIDR ranges. It is `true` in production and `false` elsewhere unless set.
- **`SHARE_TOKEN_SECRET` signs gallery links** and nothing else. It is required, at least 32 characters, and must differ from `BETTER_AUTH_SECRET`; the apps refuse to start otherwise.
- **The database client skips deleted companies and photos on reads** (`packages/db/src/soft-delete.ts`, a Prisma client extension). Deleted rows are read by name, through `prisma.$withDeleted()`. Two places do: the purge in the worker and Recently deleted in the API.

## Consequences

- Links made before this change stop working once, because they were signed with the other secret. The studio copies the new address from Links.
- `TRUST_PROXY=true` believes whatever the header says. If the API can be reached around the proxy, or the proxy adds to the header instead of replacing it, a visitor can invent addresses and avoid the rate limit. List the proxy's addresses once the hosting is known.
- The filter covers direct reads only. Prisma does not show an extension the photos and companies reached through another model (`include`, `select`, a relation in `where`), writes, or raw SQL. Those queries must still filter `deletedAt` themselves.
