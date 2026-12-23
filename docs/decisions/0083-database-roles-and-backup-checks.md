# ADR-0083: Database roles, TLS and backup checks

- **Status:** Accepted
- **Date:** 2026-12-24
- **Builds on:** ADR-0061 (backups), ADR-0063 (go-live gate)

## Context

Phases 53 and 54 were left with their code-side items open: the running app connected as the database owner, so a
bug or an injected query could drop tables or rewrite the audit log; nothing stopped a remote database URL without
TLS; and a broken backup cron would stay silent until the next monthly drill.

## Decision

1. **Three roles, one script.** `npm run db:roles` (run as a superuser or the database owner) creates or checks
   `migrator`, `app_rw` and `backup_reader`; hands every existing object in `public` and `drizzle` to `migrator`;
   grants `app_rw` SELECT, INSERT, UPDATE, DELETE on tables (no TRUNCATE, no UPDATE or DELETE on `audit_logs`, no
   access to the migration journal, no CREATE) and `backup_reader` SELECT only; and sets default privileges for
   `migrator` so later migrations need no grant step. Idempotent; passwords are never printed.
   `DB_ROLE_PREFIX` exists only so tests do not touch real roles.
2. **Migrations use the migrator.** `npm run db:migrate` connects with `MIGRATION_DATABASE_URL` when set, and refuses
   to run without it in staging and production. The env check refuses a migrator URL with the same user as
   `DATABASE_URL` there. Locally nothing changes.
3. **TLS for remote databases.** In staging and production, a database URL whose host is not localhost or a Unix
   socket must have `sslmode=verify-full` (`require` is refused: it does not check the server's identity).
4. **Monitoring.** `npm run ops:check` adds `db_role_too_powerful` on servers (superuser, may create roles or
   databases, bypasses row security, may create in `public`, owns tables, may change the audit log) and, when
   `BACKUP_LOCAL_DIR` is set, `backup_missing` or `backup_stale` (newest encrypted dump older than 26 hours).
5. **Backup preflight.** `scripts/backup-preflight.sh` checks the server's backup setup before the first night and
   after changes, PASS/FAIL per check, non-zero exit on failure.
6. **Exports.** Fee and expense CSV downloads now record the row count in the audit entry, like the owner report and
   the report-card zip already did.
7. **Runbook.** `docs/operations/database-security.md` (roles, network, TLS, secrets rotation, two-factor, export
   review); the server steps are lines S1–S9 of the go-live checklist.

## Release gate

- [x] On a fresh database: roles set up, schema built by `migrator`, `app_rw` cannot create, alter, drop, truncate or
      touch the audit log or migration journal; `backup_reader` reads tables of later migrations and writes nothing;
      `ops:check` flags the migrator and passes `app_rw`; stale and missing backups alert
      (`tests/integration/phase54.test.ts`). TLS and migrator rules (`tests/unit/env.test.ts`).
- [ ] Applied on the real server (go-live checklist S1–S9).

## Consequences

- Seeding and `db:reset` stay local-only and still use `DATABASE_URL`.
- Changing the owner of objects needs a superuser or a member of both roles; on a managed database use its owner
  role as `DB_ADMIN_URL`.
- Row-level security (Phase 56) can later be enforced against `app_rw`, which does not bypass it.
