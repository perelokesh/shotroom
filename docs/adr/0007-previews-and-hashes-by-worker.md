# 7. The worker makes previews and fingerprints; the original is never touched

Date: 2026-12-04. Status: accepted.

## Context

After an upload the studio only had a file name in a table. Photographers need to see the picture, and later stages (sharing, albums, duplicate checks) need a fingerprint of the original, its size in pixels and the time it was taken. Making these takes seconds to minutes per file and must not slow down or break the upload.

## Decision

- **The work runs in `apps/worker` on pg-boss**, the queue that already lives in our PostgreSQL. The queue is `process-image`. The API sends one job when an upload completes. If the queue is down, the upload still succeeds and the sweep (below) picks the photo up.
- **A job does these things, in this order:** download the original to a temporary file while computing its SHA-256, read its size and capture time, make a preview (longest side 2048 px) and a thumbnail (480 px), store both next to the original, and save everything about the photo in one database transaction. The temporary folder is always removed.
- **The original is never changed.** Preview and thumbnail are new files: `c/{companyId}/i/{imageId}/preview.jpg` and `thumbnail.jpg`.
- **RAW files use the preview inside the file.** ExifTool (`exiftool-vendored`, which needs Perl) pulls out the embedded JPEG; it is accepted only if it starts with the JPEG marker and can be decoded. We do not develop RAW data ourselves. A RAW with no usable preview is marked **unavailable** with a plain sentence, and the original stays safe.
- **Copies are upright and carry no camera data.** Rotation is applied to the pixels. All metadata, including GPS position, is removed from the copies, so a preview can be shown to a client without leaking where it was taken. The original still has everything.
- **`takenAt` is the time on the camera's clock**, stored as if it were UTC and shown as written. Cameras do not record a time zone reliably, so we do not guess one.
- **Retries:** a failed job is tried again up to 4 more times with growing waits (30 s, then doubling). Only problems that retrying can fix are retried (storage or database trouble, a short download). A file that can never be read is saved as unavailable straight away. After the last attempt the photo is marked finished with a "gave up" message so it does not wait forever.
- **A sweep is the safety net.** The worker looks at start and then every minute for uploaded photos that are still unprocessed after 5 minutes and sends their jobs again. A job is sent with the image id as its singleton key, so sending twice never means processing twice.
- **The API shows three preview states:** `PENDING`, `READY` and `UNAVAILABLE`. Thumbnail and preview addresses are signed for one hour and only given out when both copies exist. The web page asks again every 2 seconds while any photo is pending, and keeps the addresses it already has so pictures do not flicker.

## Consequences

- **Perl must be installed** wherever the worker runs (macOS has it; the production image will need it).
- **There is no "process again" command yet.** Photos uploaded before this stage are processed by the sweep only if they are still unprocessed; to redo a finished photo, clear its `processedAt` in the database.
- The preview is only as good as what the camera put in the RAW file. Some cameras store a small one. The thumbnail can be small too in that case.
- Signed addresses change on every list request. The web page hides this; any other client should not cache by address.
- ExifTool runs as separate processes (at most 2). A file that makes it hang is stopped after 60 seconds and retried.
- HEIC, upload presets, albums and sharing are later stages.
