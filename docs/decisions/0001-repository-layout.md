# ADR-0001: Repository layout, package manager and shortlist

- Status: Accepted (Phase 01)
- Date: 2026-12-03

## Context

README section 32.3 describes an `apps/` + `packages/` monorepo. README section 46 describes a single Next.js project with `src/modules`. Phase 01 asks us to choose one. The team is small, and there is no second deployable app yet.

## Decision

Use a **single Next.js project** (App Router, TypeScript) with the section 46 layout inside `src/`. Keep module boundaries as folders under `src/modules/` when they are first needed. Do not create empty folders or workspace packages. Add workspace tooling only when there is a clear benefit.

Use **npm** as the package manager (the phase brief scripts use `npm run`). Node is pinned to 22 in `.nvmrc` and `package.json` `engines`.

## Alternatives considered

- `apps/` + `packages/` monorepo: more setup and tooling, no benefit before a second app exists.
- pnpm: fine, but adds a tool to install. Can be revisited by a new ADR.

## Consequences

- Positive: simple setup, one `package.json`, fast CI.
- Negative: extracting a package later needs some moving of files.
- Security and cost: none. GitHub free tier is enough.

## Shortlist for later phases (not decided here)

- ORM: Prisma is the baseline (ADR-009). Drizzle only after a short spike. Decide in Phase 03.
- Authentication: Better Auth or an equivalent maintained library. Make a short proof of concept before locking in. Decide in Phase 05.
