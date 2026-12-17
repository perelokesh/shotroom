# 11. Clients, tags, iPhone photos and account email

Date: 2026-12-06. Status: accepted; the part on iPhone photos is superseded by ADR 19.

## Context

The review of the first version found four gaps a studio would hit in its first week: likes belonged to an anonymous browser, so the studio could not tell whose favourites they were; there was no way to group photos; iPhone photos (HEIC) were refused; and a forgotten password locked a studio out for good.

## Decision

- **Clients are named by the client, once, and never need an account.** After the first like or download, the gallery asks for a name and an optional email (skippable, asked once per browser). `ClientVisitor` ties the browser's random visitor id to a `Client` of that studio; the same email in two galleries is one client. `DownloadEvent` records each download that was handed out (READY), not each request. The studio sees this per link (`GET /shares/:id/activity`) and per client (`GET /clients`).
- **Tags are free words per studio**, matched without case and kept in the first spelling used (`Tag`, `ImageTag`). A tag no photo carries any more is deleted. The library filters by one tag at a time. Albums can still come later; tags cover "find the ceremony photos" now.
- **HEIC is decoded by libheif in WebAssembly** (`heic-decode`), because the sharp build we install cannot decode HEVC (a patent-encumbered codec) and building libvips with libde265 ourselves would tie the worker to one machine image. The decoded picture goes through the same steps as a JPEG. Its colour profile is not carried over yet: Display P3 colours are read as sRGB, so copies are slightly less saturated on wide-gamut screens.
- **Thumbnails and grid images are WebP**; previews and download copies stay JPEG, since people save and open those elsewhere. `ImageVersion.contentType` says which, so older JPEG thumbnails keep working.
- **Account email goes through SMTP** (`SMTP_URL`, `MAIL_FROM`); locally that is Mailpit. Better Auth sends the password reset (one hour, once, other sessions signed out) and the address confirmation. Signing up does not wait for the confirmation, and sending is not awaited, so the response time does not reveal whether an account exists.

## Consequences

- A client's name is whatever they type. It is a convenience for the studio, not proof of identity.
- HEIC decoding in WebAssembly is slower than native (about a second for a 12 MP photo) and needs the whole decoded picture in memory (about 50 MB). Fine for the worker's two jobs at a time; revisit with a native libheif build if volumes grow.
- Production needs a real SMTP provider before launch, and email confirmation should become required once it exists.
