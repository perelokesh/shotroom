# Continuous integration (GitHub Actions)

Every pull request is checked automatically on GitHub. You do not log in to anything: the workflow files in `.github/` are the whole setup.

## What runs

| Workflow          | When                             | What it does                                                                                 | Required to merge?    |
| ----------------- | -------------------------------- | -------------------------------------------------------------------------------------------- | --------------------- |
| `ci.yml`          | Every pull request, push to main | Lint and format, type check, tests, build, and Integration (below). The last job is `ci-ok`. | Yes: `ci-ok`          |
| `secret-scan.yml` | Every pull request, push to main | Scans the whole git history for passwords and keys (gitleaks).                               | Yes, once stable      |
| `pr-title.yml`    | Every pull request               | Checks the title looks like `type(scope): summary`.                                          | Yes: `Check PR title` |
| `audit.yml`       | Mondays, and on demand           | Checks locked production dependencies against known vulnerabilities.                         | No                    |
| Dependabot        | Mondays                          | Opens one grouped pull request for dependency updates, one for actions                       | No                    |

`.github/actions/setup/action.yml` is the shared setup (Node from `.nvmrc`, pnpm from `package.json`, cached install). Every CI job uses it.

### The Integration job

It starts Postgres, SeaweedFS and Mailpit with `docker compose`, writes a `.env` from `.env.example` with throwaway values for `BETTER_AUTH_SECRET` and `SHARE_TOKEN_SECRET`, applies the migrations and checks they match `schema.prisma` (`pnpm db:check`), then runs `pnpm dev` and, against it, `pnpm verify` (the seven verify scripts) and `pnpm e2e` (Playwright, Chromium). When it fails, the log of the apps is printed and the Playwright report is kept as an artifact for 7 days. Locally: `pnpm services:up`, `pnpm dev`, then `pnpm verify` and `pnpm e2e`.

## Reading a failure

1. Open the pull request and click **Details** next to the red check, or open the **Actions** tab.
2. Click the red job. The step that failed is expanded. The error is the same one you would see in the terminal.
3. Run the same command locally: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test` or `pnpm build`. `pnpm check` runs all of them.
4. Fix, commit, push. The checks run again.

If a job fails only on GitHub, the usual causes are a file that exists only on your machine (such as `.env`), a lockfile that does not match `package.json`, or a different Node version. CI uses the version in `.nvmrc`.

## Secrets

- A secret is a password, token or key. It never goes in git, in a workflow file, in a log or in a pull request description.
- Local secrets live in `.env`, which git ignores. `.env.example` holds only fake values.
- CI needs no secrets today. Tests use stubs and a placeholder database address.
- When a secret is needed (for deployment, later), add it under **Settings → Secrets and variables → Actions**. Use an **environment** secret (for example `production`) so it is only available to jobs that deploy to that environment.
- If a real secret is ever committed, assume it is public. Revoke it at the provider first, then remove it from the code. Deleting the commit is not enough.
- Install the local scanner with `brew install gitleaks`. The pre-commit hook then checks staged changes. `pnpm secrets:scan` scans the whole history.

On a private repository GitHub's own secret scanning is a paid add-on, which is why gitleaks runs in CI instead.

## Known advisories

`pnpm audit` currently reports one high-severity advisory, which is acknowledged in `pnpm-workspace.yaml` under `auditConfig`:

- **GHSA-7589-6fvf-x4pw**: a slow-matching (ReDoS) weakness in `effect` 3.22.0 or older. Fixed in 3.22.1.
- It reaches Shotroom only through Prisma's command-line tooling (`packages/db` → `@prisma/client` → `prisma` → `@prisma/config` → `effect`). Shotroom does not pass user input to it.
- Prisma is pinned to 7.10.1 on purpose (ADR 0002), so this is not fixed by updating `effect` alone.
- Review: when Prisma is upgraded, or by 2027-03-01, whichever is first. Then remove the line from `auditConfig` if the advisory no longer appears.

Add a new entry here every time you acknowledge an advisory. Never leave one unexplained.

## Branch rule for main

A rule that blocks merging until `ci-ok` is green needs GitHub Pro for a private repository. With it:

1. **Settings → Rules → Rulesets → New branch ruleset**, name it `main`, enforcement **Active**, target the default branch.
2. Turn on **Restrict deletions**, **Block force pushes** and **Require a pull request before merging** (0 approvals while you are alone).
3. Turn on **Require status checks to pass**, and add `ci-ok`, `Scan for secrets` and `Check PR title`. They only appear in the list after they have run once.

Without Pro, CI still runs and shows red or green, but nothing stops a merge. Treat red as a stop sign.

## Cost

Private repositories get a monthly allowance of free Actions minutes, and each job is rounded up to whole minutes. A pull request here uses about 6 to 8 minutes. Dependabot runs do not count. Check **Settings → Billing** if you ever see a bill.

## When hosting starts

Not built yet. The plan, so nothing here needs redoing:

- A `deploy.yml` that runs after `ci-ok` is green on main, using a `staging` environment and, later, a `production` environment that needs your approval.
- Environment secrets for the database address, storage keys and the hosting token. Cloudflare R2 and the hosting provider can use short-lived credentials instead of stored keys where they support it.
- A Postgres service container in the test job, once there is database code to test.
- Pin the SeaweedFS image in `docker-compose.yml` to a version instead of `latest`.
- Pin every action to a commit SHA (Dependabot keeps them updated).
