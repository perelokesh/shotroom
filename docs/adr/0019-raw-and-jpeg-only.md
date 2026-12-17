# 19. RAW and JPEG only

Date: 2026-12-17. Status: accepted. Supersedes the part of ADR 11 on iPhone photos.

## Context

ADR 11 added iPhone photos (HEIC and HEIF). sharp's build cannot decode HEVC, so the worker decoded
them with libheif in WebAssembly (`heic-decode`). That was slow (about a second for 12 MP), needed
about 50 MB of memory per photo, and turned Display P3 colour into sRGB. It meant a native-code
dependency the rest of the stack does not need, and it served a format the product's users, working
photographers, do not deliver from: their cameras save RAW and JPEG.

## Decision

We will take RAW and JPEG files only.

- `ImageKind` is `RAW | JPEG`. Migration `20261217150000_raw_and_jpeg_only` makes the enum again
  without `HEIC`. It refuses to run while any photo of that kind exists, deleted ones included, and
  says how many. What happens to such photos is open question 2 of the roadmap, for the owner to
  answer; once that answer is carried out and no such row is left, the migration runs. It changes
  nothing when it refuses.
- A `.heic` or `.heif` file is refused, in the web app before anything is sent and by the API, with
  "Set your camera to save JPEG or RAW, then upload again." (`uploadRefusal` in
  `packages/shared/src/uploads.ts`; the extensions are `PHONE_FORMAT_EXTENSIONS` in
  `image-files.ts`). Other unknown files get the list of types that work.
- The upload dialog's file picker lists RAW and JPEG extensions only.
- The worker no longer decodes HEIC; `heic-decode`, its type declarations and its test file are
  removed.

## Consequences

- One decoding path per kind: sharp for JPEG and for the JPEG inside a RAW file.
- A studio that shoots on a phone must set it to save JPEG first.
- The HEIC kind appears only in this ADR, the changelog, the refusal rule (which has to know the
  extensions to name them), the migration that removes it, and the earlier, applied migration that
  added it, which cannot be changed.
