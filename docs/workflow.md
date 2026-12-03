# How we work on Shotroom

Written for one developer, and ready for a team. Every practice is labelled:

- **Now**: do it from today.
- **Before launch**: set it up before the first real studio uses Shotroom.
- **When the team grows**: leave it until a second person joins.

| Practice                                            | When                |
| --------------------------------------------------- | ------------------- |
| Branch per change, squash merge, no direct push     | Now                 |
| PR titles as `type(scope): summary`                 | Now                 |
| PR template and self-review                         | Now                 |
| Issues, labels and a project board                  | Now                 |
| Docs and decision records in the repo               | Now                 |
| Versions, tags and a changelog                      | Before launch       |
| Staging environment and approved production deploys | Before launch       |
| Required reviews, CODEOWNERS, release automation    | When the team grows |

## The loop (Now)

1. Pick an issue from the board, or write one.
2. Start from an up-to-date `main`: `git switch main && git pull && git switch -c feat/short-name`.
3. Make small commits. Run `pnpm check` before you push.
4. Push and open a pull request. Fill in the template.
5. Wait for `ci-ok` to go green. Read your own diff on GitHub, file by file. A diff in the browser shows mistakes that the editor hides.
6. **Squash and merge**, delete the branch.
7. `git switch main && git pull`.

If you cannot explain a change in one sentence, do not merge it yet. That applies to code written by Claude as much as to code you wrote.

## Branches (Now)

- `main` is the only long-lived branch and it always works. There is no `develop` branch.
- Name branches `type/short-description`: `feat/share-link-expiry`, `fix/heic-preview`, `chore/update-deps`, `docs/environments`.
- A branch lives a few days at most. Merge small and often.
- Never push to `main` directly. Once the branch rule exists (see `docs/ci.md`), GitHub enforces this.

## Commits and pull request titles (Now)

Format: `type(scope): summary`.

| Type       | Use it for                                 |
| ---------- | ------------------------------------------ |
| `feat`     | A new ability a studio or client can see   |
| `fix`      | A bug fix                                  |
| `docs`     | Documentation only                         |
| `refactor` | Code change that does not change behaviour |
| `test`     | Tests only                                 |
| `perf`     | Speed or memory improvements               |
| `build`    | Build setup, dependencies, Docker          |
| `ci`       | GitHub Actions and checks                  |
| `chore`    | Everything else that is housekeeping       |
| `revert`   | Undoing an earlier change                  |

- Scope is optional and in brackets: `api`, `worker`, `web`, `landing`, `db`, `shared`, `storage`, `config`, `ci`, `docs`, `deps`.
- Write the summary in the imperative, lowercase, no full stop, under about 70 characters: `fix(worker): read the embedded preview of Sony RAW files`.
- Add `!` after the scope for a breaking change: `feat(api)!: rename share link fields`.
- Pull requests are squash-merged, so **the PR title is the commit on `main`**. The `PR title` check enforces the format. Commits inside a branch can be rough, but never leave `wip` or `asdf` as the final title.

## Pull requests (Now)

- One idea per pull request. Aim for under about 400 changed lines. If it is bigger, split it.
- Alone, you cannot approve your own work, so required approvals stay at zero. The checks and your own read-through are the review.
- Never merge red. Never merge something you have not run or read.
- When a change affects the database, read the generated SQL in the migration before merging.

## Tasks (Now)

- Tasks are GitHub **Issues**. Write the title as something a studio or a client can do: "Client can download the original from a share link".
- The **project board** has four columns: Backlog, Ready, In progress, Done. Keep at most two items in progress.
- **Milestones** are the build phases from the plan: 0 Setup and upload spike, 1 Upload to grid, 2 Albums and tags, 3 Share link and client gallery, 4 Likes, selection and downloads, 5 Harden and package.
- Put `Closes #12` in the PR description so the issue closes itself on merge.
- **Labels:** `bug`, `feature`, `chore`, `docs`, `security`, `blocked`, `needs-decision`, plus one label per area: `area:api`, `area:worker`, `area:web`, `area:landing`, `area:infra`.

## Hotfixes (Now)

There is no separate process. Branch `fix/...` from `main`, keep it small, merge as soon as `ci-ok` is green. Once there is a production environment, deploys go through the same path.

## Versions and releases (Before launch)

Nothing is deployed yet, so there is nothing to release. When it starts:

- Version tags look like `v0.3.1`. Stay on `v0.x` while Shotroom is an MVP. The first release a real studio depends on is `v1.0.0`.
- Tag `main` only, at the moment you deploy: `git tag -a v0.1.0 -m "First staging build"` then `git push origin v0.1.0`. Create a GitHub Release from the tag and paste the changelog section into it.
- `CHANGELOG.md` is kept by hand, in plain language for a studio, not as a list of commits. Add a line under **Unreleased** in any pull request a user will notice. At release time, rename Unreleased to the version and date.
- Database migrations ship in the same pull request as the code that needs them. Never edit a migration that has already been applied anywhere. Add a new one.
- Automated releases (for example release-please) come **when the team grows** or releases become frequent.

## Documentation and decisions (Now)

- `docs/README.md` is the index. Update the docs in the same pull request as the change.
- Write an **ADR** (`docs/adr/`) when a decision is hard to undo or you would otherwise explain it twice. Copy `docs/adr/template.md`, give it the next number, and keep it to one page.
- Never rewrite an accepted ADR. Write a new one that supersedes it, and mark the old one superseded.
- Keep the root `README.md` short. It is the front door, not the manual.

## One-time GitHub setup (Now)

Do these in the browser or terminal once. They are settings, so they are not part of any pull request.

1. **Settings → General → Pull Requests:** allow **squash merging** only (untick merge commits and rebase merging), set the squash commit message to **Pull request title**, and tick **Automatically delete head branches**.
2. **Create the labels** from the Tasks section. With the GitHub command-line tool (`gh auth login` once, then from inside the repo):

   ```bash
   gh label create bug --color d73a4a --force
   gh label create feature --color 0e8a16 --force
   gh label create chore --color ededed --force
   gh label create docs --color 0075ca --force
   gh label create security --color b60205 --force
   gh label create blocked --color 000000 --force
   gh label create needs-decision --color fbca04 --force
   gh label create area:api --color c5def5 --force
   gh label create area:worker --color c5def5 --force
   gh label create area:web --color c5def5 --force
   gh label create area:landing --color c5def5 --force
   gh label create area:infra --color c5def5 --force
   ```

3. **Milestones:** create the six build phases (Issues → Milestones → New milestone).
4. **Project board:** Projects → New project → Board. Columns: Backlog, Ready, In progress, Done. Turn on the built-in workflow that adds new issues from this repository automatically.
5. **Branch rule** (needs GitHub Pro for a private repository): follow "Branch rule for main" in `docs/ci.md`, and require `Check PR title` as well.
6. **Two-factor authentication** on your GitHub account, if it is not already on.
7. Close or recreate any Dependabot pull request that was opened before the PR title check existed. Comment `@dependabot recreate` on it. Older ones are titled `Bump ...` and will fail the title check.
