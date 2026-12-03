# Implementation status

Update this file at the end of every working session.

```text
Current phase: 03 - Database connection and migration workflow (code complete, awaiting push, PR and CI)
Current branch: phase/03-database-migrations
Latest commit: feat: add database connection and migration workflow
Completed in this session: Drizzle ORM + node-postgres (ADR-0002, replaces Prisma baseline of ADR-009), lazy Zod env
  validation (src/lib/env.ts), typed client (src/lib/db), convention helpers, baseline migration 0000 (set_updated_at()
  trigger function + app_meta table, no domain tables), hand-written down path, idempotent synthetic seed,
  seed/reset production + non-local guards, db:* npm scripts, docker-compose.yml, CI "database" job,
  docs/development/database.md.
Files changed: package.json, package-lock.json, drizzle.config.ts, drizzle/*, src/lib/env.ts, src/lib/db/*, scripts/*,
  tests/unit/{env,db-safety}.test.ts, tests/integration/migrations.test.ts, vitest*.mts, .github/workflows/ci.yml,
  .env.example, docker-compose.yml, .prettierignore, docs/decisions/0002-*.md, docs/development/database.md
Commands/tests run and results (local, PostgreSQL 16.15): format:check, lint, typecheck, build (without DATABASE_URL) pass;
  npm test 33 passed; npm run test:db 6 passed (clean rebuild, re-run no-op, seed twice no duplicates, production refusal
  for seed and reset, updated_at trigger, down path). drizzle-kit check OK.
Known bugs or incomplete work: The GitHub CI "database" job and docker-compose.yml have NOT been run yet (no Docker or
  GitHub access in the build sandbox). Phase 02 manual mobile/desktop check still outstanding. Drizzle is 0.x (pinned).
  Production Postgres host and where migrations run in production are undecided (Phase 03 brief blocker).
Database migration status: 0000_baseline_conventions (app_meta + set_updated_at). Applied locally only.
Security/tenant-isolation checks: No secrets committed (.env.example holds throwaway local credentials only). Error
  messages never print DATABASE_URL. Seed/reset refuse production. No tenant tables yet; RLS starts Phase 04.
Next smallest task: Push phase/03-database-migrations, open PR, confirm both CI jobs are green, merge. Then Phase 04.
Do not do yet: Tenant/user/domain tables, RLS policies, authentication, permissions.
```

## Phase log

| Phase | Status                    | Commit      | Date       | Notes                                                                     |
| ----- | ------------------------- | ----------- | ---------- | ------------------------------------------------------------------------- |
| 00    | Not started               |             |            |                                                                           |
| 01    | Complete                  | PR #2, #3   | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main  |
| 02    | Complete (merged)         | PR #4       | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding |
| 03    | Code complete, not pushed | see git log | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). CI database job not yet run        |
