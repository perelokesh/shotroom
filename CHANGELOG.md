# Changelog

What changed in Shotroom, in words a studio understands. Newest first. Versioning rules are in `docs/workflow.md`.

## [Unreleased]

### Added

- Home: the first page is now Home. It shows tomorrow's events with who shoots them and any clash, the events of the next two weeks, the work waiting (events over with no photos, enquiries with no reply in three days, links that end within a week) and the newest activity, each with how many there are and a link to the full list. Payments due reads "Payments start with the next update" until payments exist.
- Uploading: All photos has moved to its own page (All photos in the sidebar), and a project's Overview has its own "Add photos", which uploads into that project.
- Events have their own page: open one from a project, Home or a person on Team to see its date, place and photographers, and the photos filed under it. Photos added there go straight under that event, so Home stops listing it as over with no photos.
- Confirm deal: confirming an enquiry now opens a form with the client (name, email, phone), the project name and the first event with its date, place and photographers, each with their role on the day. One click makes all of it and opens the project (ADR 0021).
- Double booking: if a photographer is already on another event that day, the event form and Confirm deal say who and where, and offer "Add anyway" or "Cancel". Nothing is saved until you choose.
- Team: say what each person does (photographer, videographer, second shooter, editor, drone). Opening someone shows their coming events and marks the ones that fall on the same day. Deactivate is in the same panel.
- The project page shows each photographer's role on the event and the client's phone number.
- The studio app uses the studio's own accent colour from its settings. Errors stay red whatever the accent.
- Activity: a new page lists what happened in the studio, newest first: deals confirmed, events added, photos uploaded (one line per batch, with how many) and share links made, each with who did it and a link to the project or event. Filter by project or by kind (ADR 0020).

### Removed

- iPhone picture files are no longer taken: uploads are RAW and JPEG only, as cameras save them. Such a file is refused with "Set your camera to save JPEG or RAW, then upload again." (ADR 0019).

### Added

- Project foundations: the apps, shared packages, local database and photo storage, and automatic checks on every change. Nothing is released yet.
- Photo upload, first version: JPEG and RAW files go straight from the browser to storage in parts, retry on their own and continue after a dropped connection. The original file is stored exactly as sent.
- Login: create an account with email and password, name your studio, and sign out. Photos belong to the studio and can only be reached by its members. There is no email check or password reset yet, and anyone can still create an account, so this runs on a developer's computer only.
- Photo previews: after an upload, the worker makes a large preview and a small thumbnail of every photo, records its size in pixels, the time it was taken and a fingerprint (SHA-256) of the original, and the photo list shows a grid of thumbnails that opens large. A RAW file with no preview inside it says so instead of showing a blank. Location data is removed from the copies.
- A calmer photo page: uploads appear as tiles in the photo grid with one progress line for the whole batch, filters show the photos that need attention or are still in progress, and photos can be selected and deleted. Cancelled uploads no longer come back as failed photos.
- Uploads that were never finished (the tab was closed, the laptop slept) no longer get stuck: the studio can delete them from the grid, and after a day they are marked as not finished on their own. Their space in storage is freed.
- Sharing: select photos and choose Share to make a private link. Name the gallery, choose how long the link works (30 days unless you change it) and what the client may download. All links are under Links, where you can copy one again or turn it off.
- The client gallery: clients open the link without an account and see the photos large, in their own shape, with previous and next (arrow keys or a swipe). They download the original exactly as uploaded, a full-size JPEG or a web-size copy, if the link allows it. Copies are made the first time they are asked for.
- Studios can download any of their own photos in the same three qualities.
- An upload interrupted by closing the page continues where it stopped when you add the same file again.
- The client gallery shows photos in uneven columns, each at its own shape, in the studio's order from left to right. Photos in the grid are sharp on high-resolution screens, using a grid-sized image (1080 px) rather than the full preview, so galleries stay quick to load. Hovering a photo shows a heart and a download button (always shown on phones). A client's likes stay in their browser, and the studio sees the number of likes under Links.
- Tags: select photos and choose Tag to put a word such as "ceremony" on them. Tags appear next to the filters with their counts, filter the library, and show in the photo view.
- Clients: the first time someone likes or downloads in a gallery, it asks (once, and they may skip) for their name and, if they like, an email. The new Clients page lists everyone with their links, likes and downloads, and each link under Links shows who liked which photos and how many files they downloaded.
- Forgot your password: Sign in has a "Forgot password" link that emails a link to choose a new one (valid one hour, once). New accounts get an email to confirm their address. Locally, every email lands in Mailpit at http://localhost:8025.
- Recently deleted: deleted photos stay for 30 days and can be restored, then their files are removed for good. Right after a delete, Undo brings them back.
- The library loads a page at a time as you scroll, so a studio with tens of thousands of photos opens quickly. Select all still selects every photo of the filter.
- The photo view moves to the previous and next photo with the arrow keys, and says why a photo has no preview.
- A photo uploaded twice is marked "=" and the photo view names the earlier copy, so the studio can delete one.
- Each studio has a storage limit (`STUDIO_STORAGE_LIMIT_GB`, 1000 GB unless set). An upload past it is refused with how much is used.
- `pnpm db:seed` makes a demo studio with sample photos. A landing page (apps/landing) explains the product.
- Dark mode follows the system setting, and gallery and page titles use a book face.

### Changed

- Thumbnails and gallery grid images are WebP, about a third smaller than the JPEGs they replace. Previews and downloads stay JPEG. Photos processed before keep their JPEG files.
- Every part of an upload carries its MD5, and storage refuses a part that arrives damaged, so a broken file is caught at once instead of after the upload.
- Three files upload at the same time, and a one-part file needs one request fewer.
- Only the studio owner can delete photos or turn a link off.
- A RAW file whose only preview inside is small (under 1000 px) still gets copies, and says that they are small.
- The worker writes structured logs, like the API.

### Fixed

- Sizes are shown in steps of 1000 (73.4 MB), as the operating system shows them.
- Requests that change data from another website are refused.

### Checks

- CI runs a new Integration job against real Postgres, storage and Mailpit: migrations (and that they match the schema), all six verify scripts, and an end-to-end browser test in which a studio uploads and shares, a client likes and downloads, and the download is checked byte for byte against the original.
