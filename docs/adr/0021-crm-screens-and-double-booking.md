# 21. CRM screens: a deal in one step, double booking, and the studio accent

Date: 2026-12-17. Status: accepted.

## Context

Stage 3 asked for the CRM admin screens from the "Shootroom CRM screens" canvas: confirming a deal with its client, project, first event and team; a warning when a photographer is already booked that day, with "Add anyway" or "Cancel"; professions as chips on the Team page; each person's events and clashes; and the studio's own accent in place of the default red. Until now, converting an enquiry made only a client and a project, the API had no idea of a clash, and the accent colour also marked errors.

## Decision

- **Confirming a deal is one request.** `POST /enquiries/:id/convert` also takes `client` (name, email, phone), `firstEvent` (the event fields and its photographers with roles) and `allowDoubleBooking`. Everything is checked before anything is written, so a deal that is refused saves nothing. An email that matches an existing client of the studio reuses that client as they are.
- **A double booking is a 409, not a rule.** When one of the chosen photographers is on another live event of the studio on any day the new event covers (`date` to `date + days - 1`), creating it, changing its date, days or team, or confirming a deal answers 409 with `{ error, clashes }`. Each clash names the photographer, the other event and its project. Sending `allowDoubleBooking: true` saves it anyway. The flag is not stored: the clash still shows on the person's events.
- **`GET /team/:id/events`** lists a person's events from today on (and those with no date yet), soonest first, each with the events of theirs it shares a day with. At most 100.
- **Professions are a fixed list.** `Photographer.professions` holds `PHOTOGRAPHER`, `VIDEOGRAPHER`, `SECOND_SHOOTER`, `EDITOR` or `DRONE`, checked by Zod. The role on an event stays free text: the first profession only fills it in, and the form suggests the usual roles.
- **Clients have a phone** (`Client.phone`), taken from the enquiry unless the deal form changes it.
- **Errors have their own colour.** `--danger` is always the red of the design. `--accent` is the studio's colour from its profile inside the studio app (light theme only; dark mode keeps a lighter red, so contrast holds), and the selection tint is made from it.

## Consequences

- The clash check runs in the same transaction as the write, but two members of a studio saving at the same moment can still both pass it. A clash is a warning, so this is accepted.
- Reminders on the event form are shown as designed ("1 week before, on WhatsApp and Gmail") but are not saved or sent. Payments, Notifications and the instalment plan are not built yet; the project page shows the instalment section empty.
- A studio accent that is too light shows weakly as the selection tint; Settings already refuses accents that fail contrast on white.
