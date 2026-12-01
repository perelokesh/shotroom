# 2. Stack: pnpm monorepo, Fastify, React, PostgreSQL with Prisma 7

Date: 2026-11-30. Status: accepted.

## Context

One developer, strong in TypeScript and Node.js, running locally first, with a dedicated backend (not Next.js route handlers) and a requirement that photographs never lose quality.

## Decision

- pnpm workspaces monorepo: `apps/*` and `packages/*`.
- Fastify (TypeScript) API and a pg-boss worker. React + Vite for the admin and client apps. A static landing page.
- PostgreSQL with Prisma 7 (Rust-free client, driver adapter `@prisma/adapter-pg`). Chosen over Drizzle because Drizzle is mid-move to 1.0.
- S3-compatible storage: SeaweedFS locally, Cloudflare R2 when hosted. Not MinIO's community edition (archived).
- Internal packages export TypeScript source. Apps bundle them with tsdown at build time.

## Consequences

- One language everywhere and shared Zod schemas.
- Prisma needs a generate step (runs on `pnpm install`) and does not filter soft-deleted rows by itself.
- `prisma` on npm currently tags a Prisma 8 release candidate as `latest`; this repository pins Prisma 7.10.1 exactly.
