# 5. Uploads go straight from the browser to storage

Date: 2026-12-04. Status: accepted.

## Context

Studios upload RAW files of 25 to 100 MB each, often hundreds at a time, over home and venue internet that drops out. Originals must arrive byte for byte, never re-encoded. Sending every file through our own API would tie up the server, double the traffic and make large uploads fragile.

## Decision

- **The browser sends files directly to storage, in parts** (S3 multipart upload). The API never touches file bytes. It starts the upload, signs one temporary address per part, checks the result and records it in the database.
- **Parts are 32 MiB**, up to **1 GiB per file**. A failed part is retried on its own with a fresh signed address. A file that stops halfway continues from the parts storage already has.
- **The API records every upload before any byte is sent**, so a database row always exists for a stored file. The storage key is `c/{companyId}/i/{imageId}/original.{ext}`: the studio is part of the path, so every studio's files can be found, counted and deleted on their own.
- **After completing, the API compares the stored size with the size the browser announced.** A mismatch marks the image as failed.
- **Only JPEG and RAW are accepted.** HEIC is left out until its handling (previews, orientation, colour) is designed.
- **A small uploader written for this API** (`apps/web/src/upload`) is used instead of Uppy. Uppy 6 creates the multipart upload itself from the browser, which would bypass the rule that the API records every upload first. The uploader is about 150 lines, has no extra dependencies and is covered by tests.
- **The bucket must allow the web app's address (CORS)** and expose the `ETag` header, because the browser reads each part's ETag to complete the upload. `pnpm storage:setup` configures this locally. Staging and production need the same rule on the bucket.
- **The AWS SDK is set to add checksums only when required.** Its newer default puts a checksum of an empty body into every signed address, and storage then rejects the real upload.

## Consequences

- Large uploads survive flaky connections and cost the API almost nothing.
- **The upload routes have no login yet.** They act for the oldest studio in the database (the seeded "Demo Studio"). This is only acceptable on a developer's own machine. They must not be deployed until Stage 5 puts login in front of them.
- Uploads that are started and never finished leave unused parts in storage. Cleaning them up, plus per-studio limits and rate limits, comes in the hardening stage.
- The SHA-256 of each original is not stored yet. Stage 5 fills it in with a background job. Until then `pnpm verify:upload` proves, for one file, that what is stored is identical to what was sent.
- An interrupted upload continues from the Retry button, but only while the page stays open. Continuing after the page was closed needs the web app to remember the upload, which comes later.
