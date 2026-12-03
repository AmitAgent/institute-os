# Implementation status

Update this file at the end of every working session.

```text
Current phase: 04 - Tenant and institute foundation (not started)
Current branch: main
Latest commit: feat: add database connection and migration workflow (Phase 03, merged)
Completed in this session: Phase 03 merged. Drizzle ORM + node-postgres (ADR-0002), lazy Zod env validation,
  typed client, convention helpers, baseline migration 0000 (set_updated_at() trigger function + app_meta table),
  hand-written down path, idempotent synthetic seed, seed/reset production and non-local guards, db:* scripts,
  docker-compose.yml, CI "database" job, docs/development/database.md.
Files changed: see PR #5.
Commands/tests run and results: format:check, lint, typecheck, build pass; npm test 33 passed;
  npm run test:db 6 passed (verified locally on PostgreSQL 16 in Docker); CI checks and database jobs run on PR.
Known bugs or incomplete work: Phase 02 manual mobile/desktop check still outstanding. Local machine runs Node 26
  while the repo requires Node 22 (CI uses 22). Drizzle is 0.x (pinned). Production Postgres host and where
  production migrations run are undecided.
Database migration status: 0000_baseline_conventions (app_meta + set_updated_at). No domain tables yet.
Security/tenant-isolation checks: No secrets committed (.env.example holds throwaway local credentials only).
  Error messages never print DATABASE_URL. Seed/reset refuse production. RLS design starts in Phase 04.
Next smallest task: Read docs/phases/phase-04-tenant-foundation.md, list open questions, then plan Phase 04.
Do not do yet: Authentication, memberships and permissions, branches and programs, public website content.
```

## Phase log

| Phase | Status            | Commit    | Date       | Notes                                                                     |
| ----- | ----------------- | --------- | ---------- | ------------------------------------------------------------------------- |
| 00    | Not started       |           |            |                                                                           |
| 01    | Complete          | PR #2, #3 | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main  |
| 02    | Complete (merged) | PR #4     | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding |
| 03    | Complete          | PR #5     | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only            |
