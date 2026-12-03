# Phase 03: Database connection and migration workflow

**Branch:** `phase/03-database-migrations`  
**Status:** [ ] Not started  [ ] In progress  [x] Code complete (awaiting push and CI)  
**Depends on:** Phase 01.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Next.js app with CI and shells. No database.

## Goal and user value
A reproducible database workflow: a clean database is built from migrations and seeded with synthetic data.

## Included scope
- PostgreSQL connection through the chosen ORM, typed client, environment validation.
- First migration containing conventions only (id and timestamp patterns, naming). No domain tables yet (assumption; confirm).
- Safe, idempotent seed script using synthetic data only. Refuses to run against production.
- Local dev database instructions (Docker or local install) and a managed free-tier option for shared dev.
- CI job applies migrations to a clean test database.

## Excluded scope
- Tenant, user or any business tables (Phase 04 onward).
- Row-Level Security policies (designed in Phase 04, enforced from Phase 06 onward as a second layer).

## Specification references
README §32.1, §32.5, §33, §36, ADR-009

## Database changes
- Baseline migration only. Conventions to record in an ADR: id type, timestamp columns, `tenant_id` pattern, soft-delete policy, money type (integer minor units recommended).

## Modules and files expected to change
- `prisma/` (or equivalent), `src/lib/db`, `src/lib/env`, `scripts/seed`

## Security and tenant isolation
- Database URL only in environment variables. Never commit it.
- Seed guard blocks production and non-local URLs.
- No real data in any dev database.

## Test plan
- Clean database rebuild from migrations in CI.
- Seed twice: no duplicates.
- Seed refuses when the production flag is set.

## Acceptance criteria
- [x] A clean database can be created from migrations and seeded reproducibly.
- [x] Migration workflow documented, including rollback notes.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None for local. Managed Postgres free tiers have limits and are not a production guarantee.

## Git
`feat: add database connection and migration workflow` on `phase/03-database-migrations`

## Questions and blockers
- ~~Final ORM~~ Decided: Drizzle (ADR-0002). Still open: shared dev database provider, production Postgres host (Hostinger-compatible option to verify), where production migrations run.

## Handoff to the next phase
Phase 04 adds the first domain tables. Record the conventions ADR.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
