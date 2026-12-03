# Environments

An environment is a complete copy of the system running somewhere: the apps, a database and storage. Shotroom will have three.

| Environment    | When          | Where it runs                              | Data                                             | Who uses it      |
| -------------- | ------------- | ------------------------------------------ | ------------------------------------------------ | ---------------- |
| **Local**      | Now           | Your Mac, Docker for services              | Fake. Disposable. `pnpm services:reset` wipes it | You              |
| **Staging**    | Before launch | Hosting provider, separate from production | Fake and sample photos only                      | You, to test     |
| **Production** | At launch     | Hosting provider                           | Real studios and real client photos              | Studios, clients |

## Rules

1. **Same code, different settings.** Everything that differs between environments is an environment variable. The list of variables is `.env.example`. A new variable is added there, to the config schema in `packages/config`, and to the docs in the same pull request.
2. **No shared secrets.** Each environment has its own database, storage bucket, Better Auth secret and signing keys. A production key never appears on your Mac, in staging or in a chat.
3. **No real client data outside production.** Never copy production photos, emails or share links to local or staging. Use seed data and sample images. Real photos of real people are personal data.
4. **Staging is a rehearsal.** It runs the same container images and the same migrations as production will. If it works there, it should work in production.
5. **Staging is private.** Put it behind a password or an access layer, and mark it `noindex`.
6. **Share links exist in production only for real clients.** Test links from staging must not reach real people.

## How a change travels (once hosting exists)

1. Pull request, `ci-ok` green, squash-merged to `main`.
2. `main` deploys to **staging** automatically.
3. You check the change on staging, including any migration.
4. You approve the deploy to **production**. In GitHub this is an environment with a required reviewer (you), which also holds the production secrets.
5. If it goes wrong, redeploy the previous version (roll back) first, then investigate.

## Database changes

- Run the migration on staging first, then production.
- Make changes in two steps when data is involved: first add the new column or table and keep the old one, deploy, move the data, and only later remove the old one. This is what lets you roll back the code without breaking the database.
- Never run `prisma migrate dev` against staging or production. They get `prisma migrate deploy` only.

## Not built yet

These are decided here so nothing needs redoing, and built when hosting starts:

- An `APP_ENV` variable (`local`, `staging`, `production`) in `packages/config`.
- GitHub environments `staging` and `production` with their own secrets.
- The deploy workflow (see the end of `docs/ci.md`).
- Separate Cloudflare R2 buckets for staging and production.
