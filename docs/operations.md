# Operations: backups, monitoring and incidents

Nothing is hosted yet, so most of this is a plan to carry out **before launch**. What exists **now** is marked.

## Backups

Two things must never be lost: the **database** (who owns what, albums, share links) and the **originals** in storage. Previews and copies can be rebuilt by the worker, so they matter less.

| What                       | Plan (before launch)                                                                                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL                 | Automatic daily backups kept 30 days, with point-in-time restore if the provider offers it. Keep one copy outside the provider.                                   |
| Originals in storage       | Originals are never deleted in v1. Turn on every delete-protection or versioning feature the provider has, and keep a second copy in another account or provider. |
| Code and docs              | Already safe: GitHub holds the history. Local clones are copies.                                                                                                  |
| Secrets and recovery codes | In the password manager, never only on one machine.                                                                                                               |

- **Test a restore** before launch, and every quarter after that. Restore into a fresh database and open a few photos. A backup that has never been restored is a hope, not a backup. Note the date and result in the table below.
- Local data (your Mac) is disposable. `pnpm services:reset` wipes it on purpose.

| Date | What was restored | Result |
| ---- | ----------------- | ------ |
|      |                   |        |

## Monitoring (before launch)

Alert only on things that need action. Alerts that fire daily get ignored.

- **Is it up?** An outside uptime check calls `/health/ready` on the API every minute and alerts your phone and email after two failures. `/health` (liveness) tells you the process runs. `/health/ready` also checks the database and storage.
- **Errors:** an error tracker (for example Sentry, free tier) in the API, worker and web app.
- **Jobs:** alert when failed jobs pile up, or when the oldest waiting job is older than a few minutes. Uploads that never get previews are a silent failure.
- **Capacity:** database size, storage size and storage cost. Photos grow fast.
- **Logs:** structured JSON logs from the API, kept 14 to 30 days. No tokens, signed URLs or passwords in them.
- **Money:** a monthly cost alert at the provider so a bad loop cannot run up a large bill.

## Incidents

An incident is anything that hurts studios or clients right now, or may expose their data.

| Level | Example                                                        | Response               |
| ----- | -------------------------------------------------------------- | ---------------------- |
| SEV 1 | Photos visible to the wrong person, data lost, everything down | Drop everything        |
| SEV 2 | Uploads or share links failing for most users                  | Same day               |
| SEV 3 | One feature broken, workaround exists                          | Fix in the normal flow |

**First hour, in this order:**

1. **Stop the harm.** Roll back the last deploy, revoke affected share links, disable the feature, or turn on a maintenance page. Fixing the bug comes after.
2. **Write down what you see** with times: errors, screenshots, which studios.
3. **Tell affected studios early** and plainly, even before you know the cause. Say what happened, what you did and when the next update comes.
4. **Fix and verify** on staging, then production.
5. **If data may have been exposed:** rotate the secrets involved, keep the logs, work out which studios and clients were affected, and take legal advice on what you must report and to whom (see `docs/security.md`).
6. **Within three days, write a post-mortem** (below), save it in `docs/incidents/` and link the fix.

### Post-mortem template

Copy this into `docs/incidents/YYYY-MM-DD-short-title.md`.

```
# YYYY-MM-DD: short title

Level: SEV _   Duration: _   Studios affected: _

## What happened
(Plain language, in time order.)

## Impact
(Who could not do what? Was any data exposed?)

## Cause
(The real cause, not "human error".)

## What worked, what did not

## What we change
- [ ] Action, with an issue number
```

Blame nobody. The goal is a system where the same mistake is harder to make.
