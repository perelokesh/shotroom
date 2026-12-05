# Changelog

What changed in Shotroom, in words a studio understands. Newest first. Versioning rules are in `docs/workflow.md`.

## [Unreleased]

### Added

- Project foundations: the apps, shared packages, local database and photo storage, and automatic checks on every change. Nothing is released yet.
- Photo upload, first version: JPEG and RAW files go straight from the browser to storage in parts, retry on their own and continue after a dropped connection. The original file is stored exactly as sent.
- Login: create an account with email and password, name your studio, and sign out. Photos belong to the studio and can only be reached by its members. There is no email check or password reset yet, and anyone can still create an account, so this runs on a developer's computer only.
- Photo previews: after an upload, the worker makes a large preview and a small thumbnail of every photo, records its size in pixels, the time it was taken and a fingerprint (SHA-256) of the original, and the photo list shows a grid of thumbnails that opens large. A RAW file with no preview inside it says so instead of showing a blank. Location data is removed from the copies.
- A calmer photo page: uploads appear as tiles in the photo grid with one progress line for the whole batch, filters show the photos that need attention or are still in progress, and photos can be selected and deleted. Cancelled uploads no longer come back as failed photos.
