# Changelog

What changed in Shotroom, in words a studio understands. Newest first. Versioning rules are in `docs/workflow.md`.

## [Unreleased]

### Added

- Project foundations: the apps, shared packages, local database and photo storage, and automatic checks on every change. Nothing is released yet.
- Photo upload, first version: JPEG and RAW files go straight from the browser to storage in parts, retry on their own and continue after a dropped connection. The original file is stored exactly as sent.
- Login: create an account with email and password, name your studio, and sign out. Photos belong to the studio and can only be reached by its members. There is no email check or password reset yet, and anyone can still create an account, so this runs on a developer's computer only.
