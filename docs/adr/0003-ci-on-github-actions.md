# 3. Continuous integration on GitHub Actions

Date: 2026-12-02. Status: accepted.

## Context

One developer, a private repository on a personal GitHub account, no hosting yet. The repository needs automatic checks on every change, protection against committed secrets, and a way to keep dependencies current, without paying for tools yet.

On a private repository, GitHub's built-in secret scanning, push protection and dependency review are paid add-ons (GitHub Secret Protection and Code Security, which also need a Team or Enterprise plan). Branch rules on private repositories need GitHub Pro.

## Decision

- GitHub Actions runs lint and format, type check, tests and build as four parallel jobs. A final `ci-ok` job summarises them and is the one check a branch rule requires.
- One shared composite action sets up Node (from `.nvmrc`) and pnpm (from `package.json`), so the setup exists in one place.
- Workflows get a read-only token (`permissions: contents: read`). No workflow uses a secret.
- gitleaks, installed from a checksum-verified release, scans the full git history on every pull request and push to main. The same tool runs in the pre-commit hook when installed.
- `pnpm audit` for production dependencies runs weekly. It is not a required check. Acknowledged advisories are listed in `pnpm-workspace.yaml` and explained in `docs/ci.md`.
- Dependabot opens one grouped pull request a week for npm, one for GitHub Actions and one for Docker images. Prisma major versions and PostgreSQL major versions are never proposed automatically.
- Actions are referenced by major version tag for now.

## Consequences

- Free to run within the monthly minutes, with no paid GitHub features needed. Without GitHub Pro nothing stops a merge when CI is red, so the habit has to hold until the branch rule exists.
- Tests do not touch a database yet. A Postgres service container is added when there is database code to test.
- Before launch: pin actions to commit SHAs, pin the SeaweedFS image, add deployment workflows with environments.
