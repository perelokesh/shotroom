# 10. Share links, the client gallery and downloads

Date: 2026-12-06. Status: accepted. The link secret changed in ADR 0012.

## Context

Studios could upload and look at photos, but not show them to anyone. Sharing is the product's main promise: a client opens one private link, looks through the photos and downloads them in the quality they need, while the original is never touched. The design notes also asked for links that can be copied again, turned off and expire, with no search-engine exposure.

## Decision

- **A share link keeps its own list of photos** (`ShareLink`, `ShareLinkImage`, with a position for the order chosen). Albums are not needed for this (see ADR 0008).
- **The address is derived, not stored.** A token is the link's id plus 16 bytes of an HMAC of the id, 43 characters of base64url. The key is derived (HKDF) from `BETTER_AUTH_SECRET`, so there is no second secret. The studio can copy the same address again, a copy of the database cannot open galleries, and only the one exact spelling of a token is accepted. Changing `BETTER_AUTH_SECRET` turns off every link.
- **One query decides what a client sees.** `ShareRepo.gallery` and `findSharedImage` return a photo only when it is in that link, belongs to the link's studio, is uploaded and not deleted. A photo deleted after sharing disappears from the gallery at once.
- **Links expire (30 days by default, or never) and can be turned off.** An expired or turned-off link answers 410 with a plain sentence; an unknown one 404.
- **Three download qualities, chosen per link:** the original (byte for byte, saved under its own name), a full-size JPEG at quality 90 with 4:4:4 colour, and a web copy of at most 3200 px. Copies are made by the worker the first time someone asks (queue `make-copy`), then kept; the browser asks again every 2 seconds until ready. A RAW file's copies come from the largest picture inside it. Making copies at upload time was rejected: it would roughly double storage for files most clients never download.
- **Client routes are public and guarded differently:** no login, 120 requests a minute per address, `X-Robots-Tag: noindex`, `Cache-Control: no-store`, and `Referrer-Policy: no-referrer` (the web page sets it too), so a gallery address is never sent to another site. The whole API now sends helmet's protective headers and hides internal error details.
- **The web app has addresses** (React Router): `/` photos, `/links` the studio's links, `/s/:token` the client gallery.
- **An interrupted upload continues.** The browser remembers each file's upload plan (name, size and date as the key, kept under a day). Adding the same file again sends only the missing parts; a plan whose upload has since ended starts over.

## Consequences

- **Likes** are kept per link, photo and visitor. The visitor is a random id the browser keeps (`x-shotroom-visitor` header); it names nobody, and a client on another device starts with no likes. Client names and download records come with the CRM work.
- Passwords on links are not built yet. The token is the only key; turning a link off is the remedy for a leaked one.
- A gallery is signed in one answer, up to 2,000 photos. Paging comes when a real gallery is slow.
- When hosted behind a proxy, Fastify's `trustProxy` must be set, or every visitor shares one rate limit.
- The gallery grid places each photo in the shortest column (`masonryLayout`), so it reads left to right in the studio's order. Each tile offers the thumbnail (480 px), a grid image (`GRID`, 1080 px on the long side, quality 82) and the preview (2048 px) through `srcset`, and the browser picks the smallest one sharp enough for the tile: the 480 px thumbnail alone was blurry on high-resolution screens, where a 317 px tile needs about 640 px. The worker makes the grid image with the other copies at upload. Photos processed before it existed get one through the `make-copy` queue (from their preview) the first time a gallery shows them; until then the browser uses the preview.
- `pnpm verify:sharing` checks links, isolation between studios, deletes, downloads and copies against the running services.
