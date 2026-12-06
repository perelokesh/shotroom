# 8. One grid for uploads and photos, and deleting photos from the library

Date: 2026-12-05. Status: accepted.

## Context

After Stage 6 the page showed every upload twice: once as a row in the upload list, and again as a tile in "Your photos". With a wedding of several hundred files the list pushed the photos far down the page, and on a phone it was a long scroll. Studios also had no way to remove a photo, so test uploads and failed files piled up.

Albums were planned next, but are postponed until the CRM work, where an album becomes the event record. Sharing does not need them: a share link will keep its own list of the photos chosen for it.

## Decision

- **One grid.** A file being uploaded is a tile at the front of the grid (waiting, uploading with its progress, or failed with Retry and Remove). Once the library lists the photo, the tile becomes the photo. There is no separate upload list.
- **One summary line for the batch**, kept at the bottom of the screen: "Uploading 12 of 120", the percentage by bytes, Retry failed, Cancel remaining, and Close when everything is done. Files the page refuses (wrong type, empty, too large) are listed there, since they never get a tile.
- **Filters** appear only when needed: All, Needs attention (failed uploads, failed files, no preview) and In progress (uploading or waiting for the worker).
- **Selecting and deleting.** "Select" turns the grid into a selection; the bar shows the count, Select all, Delete and Done. Delete asks once, in the bar, before it happens.
- **Delete is a soft delete.** `POST /images/delete` with up to 500 ids sets `deletedAt` on the studio's finished photos (uploaded or failed). Photos still uploading are left alone; they are cancelled from their tile. Ids of other studios are ignored and the answer is only a count, so it never tells whether an id exists. It is a POST because some proxies drop the body of a DELETE.
- **Cancelling an upload now also deletes it**, so a cancelled file does not come back as a "failed" tile.
- **Leaving the page while files are uploading asks first**, because closing the tab stops them.
- **The page is wider** (72rem) so the grid shows four to six photos per row on a laptop, and two per row on a phone.

## Consequences

- **Deleted files stay in storage.** Nothing frees the space yet. A clean-up job that removes the files of photos deleted more than 30 days ago comes with the hardening stage, and gives a natural "undo" window.
- **The library shows the newest 200 photos only** (unchanged from Stage 4). Paging is the next thing to add when a studio has more.
- An upload abandoned by closing the tab stays as an "Uploading…" tile that cannot be selected or deleted. A clean-up of old unfinished uploads comes with the same hardening job. (Done in ADR 0009.)
- There is no "Retry preview" for a photo the worker could not read; there is no case yet where a second try would help.
- Albums, tags, upload quality presets and sharing are later stages. The selection bar is where their actions will go.
