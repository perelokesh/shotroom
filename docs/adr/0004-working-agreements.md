# 4. Working agreements for one developer

Date: 2026-12-03. Status: accepted.

## Context

One developer, a private repository, no hosting yet, and a plan to grow into a small team. The process should catch mistakes now and still fit a team later, without ceremony that only slows one person down.

## Decision

- **Trunk-based development.** `main` is the only long-lived branch. Changes happen on short-lived branches named `type/short-description` and are squash-merged through a pull request. There is no `develop` branch.
- **Conventional PR titles.** A pull request title is `type(scope): summary`. Because merges are squashed, the title is the commit message on `main`. A small workflow checks it.
- **Self-review is the review.** Required approvals stay at zero while there is one developer. The pull request template and `ci-ok` replace a second reviewer.
- **GitHub Issues and a project board** hold tasks. Milestones follow the build phases.
- **Changelog by hand**, written for studios, kept under an Unreleased heading.
- **Docs and ADRs live in the repository** and change in the same pull request as the code.
- Versions, tags and release automation wait until there is something to release.

## Consequences

- A clean, readable history on `main` with one commit per change, and a title format that release tooling can use later.
- Without GitHub Pro nothing stops a direct push or a red merge, so discipline stands in for the branch rule until it exists.
- When a second person joins: turn on required reviews, add `CODEOWNERS`, and consider release automation.
