# Changelog

What changed in Shotroom, in words a studio understands. Newest first. Versioning rules are in `docs/workflow.md`.

## [Unreleased]

### Changed

- Phones, tablets and desktops: on a phone every list shows one card per row instead of a table that ran off the screen. On a tablet the sidebar shrinks to icons and wide tables scroll inside their card. On a wide screen the page stops at 1440 px. Page titles get smaller on a phone, and buttons are at least 44 px tall on touch screens.
- Enquiry details, Log enquiry and Add person open as a sheet over the list on a phone or tablet, so tapping a row no longer jumps to the bottom of the page. On a desktop they stay beside the list.
- Confirm deal has its own page (/enquiries/…/confirm), with room for the whole form. Cancel goes back to the enquiry.
- Team: a row opens that person's page, which now has their phone, email and Deactivate. The list has one Status column instead of a status and a "Can be booked" switch. Members see the team but not Add person or Deactivate, and the page says only the owner can change it.
- A project's Gallery tab lists its links with Copy, Change, Turn off and who looked. It no longer repeats Share gallery, which stays in the project header. The Links page is now "All galleries", linked from that tab.
- Clients shows the people you booked. People who only gave their name in a gallery are under "Gallery visitors", with "Everyone" for both.
- Enquiries: the separate "Not booked" button is gone. Choose Not booked in Status, which asks why.
- "Studio settings" is now "Settings", the same as the sidebar. An address that does not exist shows "Page not found" with a link to Home.

- The sidebar has six places for everyone: Home, Enquiries, Projects, Clients, Team and Settings (members can see Settings but not change it). On a phone, a bar at the bottom holds Home, Enquiries, Projects, Team and More. All photos, Share links and Activity are no longer in the sidebar: open them from a project, or from "Recent activity" on Home (ADR 0022).
- A project is now a hub with six tabs: Overview, Events, Photos, Gallery, Payments and Activity. Its header reads like "Wedding 14 Feb 2027 · Rambagh Palace · Confirmed · Paid ₹0 of ₹3,00,000", with Share gallery and Upload. Overview shows who shoots each event, marks anyone also on another event those days, and says what is next.
- Events have a first and a last day instead of a date and a number of days, a venue, and can be cancelled from the event's Edit page. A cancelled event no longer counts as a clash. The reminder choice is shown but not sent yet.
- Every day you see (today, tomorrow, overdue, event days) is the day in India, wherever your computer is.
- If someone else changed a record while you were editing it, saving says "This changed while you were editing. Reload to see the latest." and keeps what you typed.

### Added

- Projects: "New project" for a booking without an enquiry, for one of your clients or a new one. A total needs an instalment plan that adds up to it, also when starting a project from a client's page (this used to fail).
- A project's Overview has its details (wedding day, photos due, notes) with "Edit details", and "Mark completed" for the owner once the photos are delivered. "Mark delivered" asks once before it saves.
- An enquiry's details can be corrected with "Edit details".
- Delete project, for the owner, on a project's Overview. It asks once, and a project that still has photos is refused until they are moved or deleted.
- Team: "Edit details" on a person's page corrects their name, phone, email and what they do.
- New project, Log enquiry, Edit enquiry, Add a person and Edit person share one form: the title and Close on top, the fields in two columns on a desktop, then Save and Cancel. On a desktop it opens above the list; on a phone or tablet, as a sheet.
- Uploading from inside a project files the photos into that project: the dialog names it and no longer lists every project of the studio.
- The Events tab has a header with how many events and their days on the left and Add event on the right, and an empty state that explains what to add. The Gallery tab has the same header.
- Opening a photo in the studio shows the photo and its name only. The Original file, Full-size JPEG and Web size buttons are gone from the studio viewer (clients still download from their gallery, as each link allows). Its type, size, pixels, date, tags and SHA-256 sit behind a details (i) button: they appear on hover or keyboard focus, and a click or tap keeps them open.
- Removed code nothing used any more: the old switch control, a photo-counting helper, and the styles of screens that are gone (the old clients table, Links headings, the person side panel).
- A gallery link's Open is now an eye icon at the end of its row, and every control on a link, and each photo in the client's gallery, shows a pointer on hover.
- The All photos page is gone, so photos from different clients are never shown together. Photos are seen and added only inside their project (its Photos tab) or one of its events. The old /photos address shows "Page not found".

- Enquiries: where they came from, the dates they asked about, the quote and a call-back day. Moving an enquiry to Not booked asks why.
- Confirm deal takes the total, the day the photos are due and an instalment plan ("Plan three instalments", "Split evenly"), which must add up to the total. A double click books the deal once.
- Payments tab: the instalment plan with due days and amounts, which can be changed until something is paid. Recording payments comes in the next update.
- Delivery: a project moves to "Photos in" when photos are uploaded and to "Gallery sent" when a link is shared. Mark it delivered from the Overview; only the owner can move it back, with a reason. Home lists a delivery that is past its due day.
- Clients: a page per client with their projects, details and private notes, and "New project" to book them again.
- Team: a page per person with their coming events and every pair of them that share a day.
- Projects can be filtered by status, delivery and wedding date.
- Home: a five-step "Get started" list for a new studio (logo or tagline, team, first enquiry, first photos, first gallery), hidden once all five are done. The next two weeks are grouped by week, and enquiries show on their call-back day.
- The activity log records enquiries, status and delivery changes, team changes, instalment plans, clashes kept on purpose, links turned off, and gallery visits, likes and downloads (grouped per link and day).

- Home: the first page is now Home. It shows tomorrow's events with who shoots them and any clash, the events of the next two weeks, the work waiting (events over with no photos, enquiries with no reply in three days, links that end within a week) and the newest activity, each with how many there are and a link to the full list. Payments due reads "Payments start with the next update" until payments exist.
- Uploading: a project's Overview has its own "Add photos", which uploads into that project. (All photos had its own page for a while; it has since been removed.)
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
