# Shotroom

[![CI](https://github.com/perelokesh/shotroom/actions/workflows/ci.yml/badge.svg)](https://github.com/perelokesh/shotroom/actions/workflows/ci.yml)

Photo sharing and CRM for photographers. Studios upload RAW and JPEG photos, tag them, and share them with clients through one private link. Originals are always kept exactly as uploaded.

## What is in the repository

| Folder             | What it is                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| `apps/api`         | Fastify API (TypeScript). Signs uploads, serves the admin and client apps                          |
| `apps/worker`      | Background jobs with pg-boss: previews, JPEG and web copies, ZIP files                             |
| `apps/web`         | React + Vite app: the studio's screens (`/`, `/links`, `/clients`) and the client gallery (`/s/…`) |
| `apps/landing`     | The public marketing page (static)                                                                 |
| `packages/db`      | Prisma 7 schema, migrations and the database client                                                |
| `packages/shared`  | Zod schemas and types used by both the API and the web app                                         |
| `packages/storage` | S3-compatible storage client and storage key rules                                                 |
| `packages/config`  | Reads and checks environment variables once, for every app                                         |
| `infra/`           | Config for local Docker services                                                                   |
| `docs/`            | How we work: workflow, environments, security, operations. Start at `docs/README.md`               |
| `docs/adr/`        | Architecture decision records: why we chose what we chose                                          |

## First-time setup (macOS)

You need Node 24 (or 22.12 or newer), pnpm 10 and Docker Desktop (or OrbStack).

```bash
corepack enable
pnpm install
cp .env.example .env
printf 'BETTER_AUTH_SECRET=%s\n' "$(openssl rand -base64 32)" >> .env   # signs logins; keep it private
printf 'SHARE_TOKEN_SECRET=%s\n' "$(openssl rand -base64 32)" >> .env   # signs client links; must differ from the one above
pnpm services:up        # PostgreSQL, S3-compatible storage and Mailpit in Docker
pnpm storage:setup      # lets the web app send files straight to storage (once)
pnpm db:migrate         # applies the migrations
pnpm dev                # api :3000, web :5173, landing :5174, worker
pnpm db:seed            # optional: a demo studio with sample photos (sign-in in apps/api/scripts/seed-demo.ts)
```

Open http://localhost:5173. It shows whether the database and storage are reachable, and lets you upload JPEG and RAW photos. Create an account, name your studio, and the uploads belong to it. Photos get a preview and thumbnail a few seconds after upload; that is the worker's job, and it needs `perl` (already on macOS and most Linux). `pnpm verify:processing` checks it end to end while `pnpm dev` is running. Run `pnpm services:reset` and you must run `pnpm storage:setup` and `pnpm db:migrate` again.

## Everyday commands

| Command                     | What it does                                       |
| --------------------------- | -------------------------------------------------- |
| `pnpm dev`                  | Runs every app with live reload                    |
| `pnpm check`                | Lint, format check, type check, tests and build    |
| `pnpm lint` / `lint:fix`    | ESLint                                             |
| `pnpm format`               | Prettier                                           |
| `pnpm typecheck`            | TypeScript, every package                          |
| `pnpm test`                 | Vitest, every package                              |
| `pnpm services:up` / `down` | Start or stop Docker services                      |
| `pnpm services:reset`       | Stop and delete local database and storage data    |
| `pnpm db:migrate`           | Create and apply a database migration              |
| `pnpm db:check`             | Check the migrations match `schema.prisma`         |
| `pnpm db:seed`              | Demo studio with sample photos                     |
| `pnpm db:studio`            | Browse the database in the browser                 |
| `pnpm storage:setup`        | Allow browser uploads to the local bucket          |
| `pnpm storage:check`        | Prove the storage setup works end to end           |
| `pnpm verify:upload`        | Upload a test file through the API and compare     |
| `pnpm verify:auth`          | Check login and that studios cannot see each other |
| `pnpm verify:processing`    | Upload test photos and check previews and hashes   |
| `pnpm verify:delete`        | Check that deleting photos works, per studio only  |
| `pnpm verify:unfinished`    | Check that unfinished uploads never get stuck      |
| `pnpm verify:sharing`       | Check share links, client gallery and downloads    |
| `pnpm verify:crm`           | Check enquiries, projects and events, per studio   |
| `pnpm verify:activity`      | Check the activity log: order, rollback, isolation |
| `pnpm verify:home`          | Check Home: each section, counts, isolation        |
| `pnpm verify`               | Every verify script, one after another             |
| `pnpm e2e`                  | Browser test of the main flow (needs `pnpm dev`)   |

## Local services

| Service       | Address                 | Notes                                               |
| ------------- | ----------------------- | --------------------------------------------------- |
| PostgreSQL 17 | `localhost:5433`        | Port 5433 so it does not clash with a local install |
| S3 storage    | `http://localhost:8333` | SeaweedFS; creates the bucket named in `S3_BUCKET`  |
| Mailpit       | `http://localhost:8025` | Catches account email (password reset, confirm)     |

## Checks on GitHub

Every pull request runs lint, format, type check, tests, build and a secret scan on GitHub Actions, and an Integration job that runs the migrations, the verify scripts and the browser test against real services. The check named `ci-ok` is the one that matters. How it works, how to read a failure and how secrets are handled: [docs/ci.md](docs/ci.md).

## How we work

Branches, commit titles, pull requests, tasks and releases are described in [docs/workflow.md](docs/workflow.md). The short version: one branch per change, a pull request titled `type(scope): summary`, wait for `ci-ok`, squash and merge.

## Rules of the repository

- Never commit `.env`. Only `.env.example` is committed.
- Originals are never re-encoded or resized. Copies are separate files.
- Every company-owned table carries `companyId`, and every query filters on it.
- A commit runs lint-staged (and a secret scan if gitleaks is installed). A push runs the type check and the tests.
