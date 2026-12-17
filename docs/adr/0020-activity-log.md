# 20. An activity log, written with each change

Date: 2026-12-17. Status: accepted.

## Context

A studio wants to see what happened without opening every project: which deals were confirmed, which events and photos were added, which galleries went out. The stage asked for an `ActivityEvent` model with "the fields and indexes in the roadmap". The roadmap is not in the repository (as ADR 0014 also found), so the fields below were decided here and are open to change by the owner.

## Decision

- **One table, `ActivityEvent`.** Per line: `companyId`, `kind` (text), `projectId` and `eventId` (both nullable, SET NULL), `actorUserId` (the member, nullable, SET NULL), `groupKey`, `count`, `payload` (JSON), `createdAt`, `updatedAt`. Indexes: `(companyId, createdAt, id)` for the log a page at a time, `(companyId, projectId, createdAt)` and `(companyId, kind, createdAt)` for the filters, and a unique `(companyId, groupKey)`. It is in `TENANT_MODELS`, so the tenant guard applies.
- **Kinds are text, checked by Zod.** `activityKindSchema` in `packages/shared/src/activity.ts` lists them and gives each its payload schema. A new kind needs no migration. A row the API does not recognise is left out of the list instead of breaking it.
- **Written in the change's own transaction.** `recordActivity(tx, ...)` in `apps/api/src/activity.ts` takes the `tx` of `prisma.$transaction`. The change and its line are saved together or not at all. A payload that does not fit its kind throws, which rolls the change back too.
- **Four kinds in this stage:** `deal.confirmed` (an enquiry converted), `event.added`, `photos.uploaded` and `share.created`. Other writes (enquiry edits, project status, deletes, moves, tags, team, settings, revoking a link) write nothing yet.
- **One line per upload batch and project.** A batch exists only in the browser, so the upload queue makes a random `batchId` when a batch starts and sends it when completing each file. The line's `groupKey` is `upload:{batchId}:{projectId}`. Each file counts it up with one `INSERT ... ON CONFLICT DO UPDATE`, so files finishing at the same moment do not collide. A page that sends no `batchId` (an older tab) gets a line per file.
- **`GET /activity`** for any member: newest first, 50 a page, `?projectId=`, `?kind=` and `?cursor=`, in the same form as the CRM lists. Another studio's project id is not an error; its lines are simply not in this studio's log.
- **The web app's Activity page** (`/activity`) has a project and a kind filter, kept in the address. Each line links to its project, or to its event (`/projects/{id}?event={eventId}`, which marks that event's row).

## Consequences

- Names of projects and events are read live, so a renamed project shows its new name. Names that may change or go away (the share link's name, the client's name) are kept in `payload` as they were.
- Writes outside a transaction must move into one before they can be logged. That is why `finishUpload` now runs as an interactive transaction when it writes a line.
- The log grows without a limit for now. Nothing removes old lines.
