# 22. The CRM after the review: state helpers, versions, one booking, and a six-place studio

Date: 2026-12-18. Status: accepted. Changes parts of ADR 0021.

## Context

The 18 Dec 2026 review ("development prompts after the review", Stages 2, 2C, 3 and 3H) found that the CRM built so far wrote status columns straight from routes, let two people overwrite each other's edits, could book a deal twice on a double click, kept event days as `date + days`, counted days in UTC, and spread the studio across nine sidebar items. It also asked for a total, a delivery day and an instalment plan on every booking, and a Home that tells a new studio what to do first.

## Decision

- **Every status moves through its state helper** (`apps/api/src/state/`: enquiry, project status, delivery, event, instalment). A helper says whether a move is allowed and answers an `IllegalMove` (403 or 409) when it is not. Routes never write a status column themselves. Delivery moves forward on its own (an upload moves it to Photos in, a share link to Gallery sent) and back only by the owner, with a reason.
- **Versioned rows.** Enquiry, Client, Project, Event, Photographer and Instalment carry `version`. Every edit sends the version it read; a stale one answers 409 with `{ error: VERSION_CONFLICT, current }`. The web app shows "This changed while you were editing. Reload to see the latest." and keeps what was typed.
- **Actor fields.** Tenant rows have `createdById` and `updatedById` (the Member id), set on every write. They are plain nullable columns without a foreign key, so removing a member never blocks or rewrites history.
- **One booking, once.** `POST /enquiries/:id/convert` and `POST /projects` take an optional `Idempotency-Key` (8 to 200 visible characters). A replay answers the stored response with `idempotent-replay: true`; the same key with another body answers 422. Answers below 500 are kept for 24 hours, per studio. The convert claims the enquiry (`status <> BOOKED`) before writing, so two clicks book it once and the second answers 409. A booking takes a total (paise), a delivery due day, the first event, its team and an instalment plan that must add up to the total.
- **Events have a first and a last day** (`dateFrom`, `dateTo`, both IST calendar days, both optional together) and a status (`SCHEDULED`, `CANCELLED`). A cancelled event no longer counts as a clash. `Event.location` is now `venue` and `Project.date` is `weddingDate`, renamed with `@map` so the columns keep their data.
- **Days are Indian days.** "Today", "tomorrow", "overdue", the activity date filters and every event day are calendar dates in Asia/Kolkata. Timestamps stay UTC.
- **Retention** is fixed at 30 days after the last event (`Project.retainUntil`), set when the plan or events change.
- **The studio has six places**: Home, Enquiries, Projects, Clients, Team, Settings, the same for every member (Settings is read-only for members). Phones get a bottom bar with Home, Enquiries, Projects, Team and More (Clients, Settings, Sign out). All photos, Share links and Activity left the sidebar; their pages stay, reached from the project hub and from Home's "Recent activity".
- **The project is a hub** with six tabs (Overview, Events, Photos, Gallery, Payments, Activity) under a header line "Wedding {date} · {venue} · {status} · Paid ₹x of ₹y".
- **Copy lives in `packages/shared/src/copy.ts`**, used by the API, the web app and their tests.

## Consequences

- Payments are not recorded yet (Stage 4A), so `paidPaise` is 0 and every instalment is Pending; the plan can be changed while nothing is paid. Refunds, cancellation and tax stay out of MVP 1: `Project.cancelledAt` and `CANCELLED` exist but have no screen.
- The Idempotency-Key is optional, so an old client or a script without one simply books once per request, as before.
- The "note" activity kind from the 2C list is not built: there is no notes feature to log.
- Read-only galleries (Stage 2B) and failed messages (Stage 6) will join Home's waiting list when they exist.
- Event reminders show on the form for display only ("Reminders are not sent yet.").
