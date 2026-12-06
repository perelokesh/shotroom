# 9. Unfinished uploads are released, not left stuck

Date: 2026-12-05. Status: accepted.

## Context

ADR 0008 left a known gap: an upload abandoned by closing the tab stayed as an "Uploading…" tile that could not be selected or deleted, and its parts stayed in storage for ever. Studios close laptops mid-upload all the time, so these tiles would pile up in every library.

## Decision

- **The studio can delete an unfinished upload.** A library tile for a photo that this page is not sending says "Upload not finished" and can be selected like any other photo. `POST /images/delete` accepts it: the photo is marked `FAILED`, hidden with `deletedAt`, and the API aborts its multipart upload in storage. If storage cannot abort it, the delete still succeeds and the bucket rule below removes the parts later.
- **The worker releases uploads nobody finished within 24 hours.** The existing one-minute sweep also looks for photos still `UPLOADING` that were started more than a day ago. Each is marked `FAILED` with the problem "This upload was not finished, so the file was not stored. Upload it again." first, and its parts are aborted second. Marking first means the API refuses to complete it, so a tab that wakes up cannot finish an upload whose parts are being thrown away.
- **Storage has a safety net.** `pnpm storage:setup` sets a bucket lifecycle rule that aborts any unfinished multipart upload after 2 days. It catches parts the API or the worker could not abort. The same rule is set on R2 when hosting starts.

## Consequences

- An upload still running after 24 hours is stopped. Even a 1 GiB file on a slow line finishes well within that.
- Deleting a photo that another tab is still sending stops that upload. The selection bar's confirmation covers this.
- Setting the lifecycle rule replaces every lifecycle rule of the bucket, so later rules (for example, purging deleted photos) go into the same list in `ensureBucketLifecycle`.
- Resuming an upload after the page was closed is still not possible. That is a separate change (the browser must remember its plans).
- `pnpm verify:unfinished` checks both paths against the running API, worker, database and storage.
