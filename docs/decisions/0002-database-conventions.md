# ADR-0002: Database conventions and ORM

**Status:** Accepted (Phase 03). Supersedes the "Prisma recommended baseline" in README ADR-009 for the ORM choice only; Zod validation is unchanged.
**Date:** 2026-12-03

## Context

Phase 03 must fix the conventions every later table follows, and pick one ORM (README §32.1 allowed Prisma or Drizzle "after a short technical spike; choose one and standardise").

## Decision: Drizzle ORM + plain SQL migrations (node-postgres driver)

Reasons:

- **No native engine binaries.** Prisma's CLI downloads a platform-specific schema engine at install/generate time. That failed in a restricted-network build environment and is a deployment risk on managed Node hosting (README §36.2). Drizzle is pure JavaScript.
- **Migrations are reviewable SQL files.** Row-Level Security (Phase 04+), triggers, check constraints and the append-only finance rules are SQL features. We write them directly in the migration instead of bolting raw SQL onto a generated one.
- **The migrator ships with the app.** `scripts/migrate.ts` uses `drizzle-orm`'s migrator, so production deploys do not need dev tooling.
- **Cheapest moment to choose.** No domain tables exist yet; reversing this decision now costs almost nothing.

Trade-offs accepted: Drizzle has no automatic down migrations (we hand-write a down file per migration, see below) and a smaller ecosystem than Prisma. Drizzle `latest` is 0.x; versions are pinned exactly. Revisit if Drizzle 1.0 introduces breaking changes.

## Conventions (apply to every domain table from Phase 04)

| Topic          | Convention                                                                                                                                                                                                                                            |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Naming         | Tables: plural `snake_case` (`fee_invoices`). Columns: `snake_case`. TypeScript properties: `camelCase`. Constraints/indexes named explicitly where they matter.                                                                                      |
| Primary key    | `id uuid PRIMARY KEY DEFAULT gen_random_uuid()` (database-generated, non-guessable). Helper: `idColumn()`.                                                                                                                                            |
| Timestamps     | `created_at` and `updated_at`, both `timestamptz(3) NOT NULL DEFAULT now()`. `updated_at` is also maintained by the shared `set_updated_at()` trigger; attach it to every table that has `updated_at`.                                                |
| Tenant scope   | Every tenant-owned table has `tenant_id uuid NOT NULL REFERENCES tenants(id)` and `UNIQUE (tenant_id, id)`. Child tables reference parents with composite FKs `(tenant_id, parent_id)` to make cross-tenant links impossible. First used in Phase 04. |
| Soft delete    | `archived_at timestamptz NULL` (NULL = active). Financial and academic rows are never hard-deleted by ordinary workflows (README §31.5). Corrections are new rows or reversal entries.                                                                |
| Money          | Integer minor units (paise) in `bigint`, plus a currency code column where needed. No floats, no `numeric` for ledger amounts.                                                                                                                        |
| Enums          | Prefer `text` + `CHECK` constraint or lookup table for values that may change per tenant; native enums only for fixed technical states.                                                                                                               |
| Technical data | Non-tenant technical tables (currently only `app_meta`) never hold business or personal data.                                                                                                                                                         |

## Migration rules

1. Change `src/lib/db/schema/*`, run `npm run db:generate -- --name=<short_name>`, then **review the SQL**. Add triggers, RLS policies and checks by hand in the same file when needed.
2. For every migration write `drizzle/down/<migration>.down.sql` **before applying it**, stating data-loss risk in a comment. Down files are never run by tooling; they are for deliberate manual rollback.
3. Never edit a migration that has been merged to `main`. Add a new one.
4. Migrations are forward-only in shared environments. Roll back by deploying a new corrective migration unless the down file is explicitly judged safe.
5. CI applies all migrations to an empty database on every pull request.
