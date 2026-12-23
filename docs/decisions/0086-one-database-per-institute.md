# ADR-0086: One database per institute (behind a switch)

- **Status:** Accepted
- **Date:** 2026-12-24
- **Builds on:** ADR-0003 (tenant from the host), ADR-0061 (backups), ADR-0083 (roles), ADR-0085 (row-level security)

## Context

Phase 55 asks for each institute's data to live in its own PostgreSQL database. A bug, a leaked app login or a
restore mistake would then reach only one institute, and an institute can be exported, restored or dropped as a
whole. Most deployments are small and a shared database is simpler to run, so this must be a choice, not a
migration everyone is forced into.

## Decision

1. **Switch `DATABASE_MODE`**: `single` (default, unchanged) or `per_institute`. In `per_institute` mode,
   `DATABASE_URL` is the **control database**. Its table `institute_databases` holds slug, domain, database name and
   status (active, suspended, erased). It holds no personal data.
2. **An institute's database** `io_<slug>` is owned by the migrator. It has the same schema and migrations as
   always, and `tenant_id` columns and row-level security stay as defence in depth. Its own role `io_<slug>_app`
   gets the grants `app_rw` has (ADR-0083). CONNECT is revoked from PUBLIC, so that role can connect to its own
   database only, not to another institute's or the control database. Its password is an HMAC of the role name under
   `INSTITUTE_DB_PASSWORD_KEY`, so it is never stored. Rotating the key means `ALTER ROLE … PASSWORD` for every
   institute (re-run `institute:create`, which finishes or refreshes).
3. **Routing.** `getDb()` returns a database object whose connections come from the current institute's pool, chosen
   when each query or transaction starts:
   - inside `withInstituteDatabase(name, fn)` (cron loops, scripts), that database;
   - otherwise the database of the request's host, found through the control registry (cached 30 seconds);
   - with neither, it throws and opens no connection.

   An unknown or suspended institute gets the usual 404. Pools are bounded (3 connections each, at most
   `INSTITUTE_POOL_LIMIT` pools, idle connections closed after 30 s, least recently used pool closed first).
   Services and Better Auth keep calling `getDb()` unchanged. Logins live in each institute's own database.

4. **Work not tied to a host** uses `acrossAllInstitutes`:
   - cron and the health check run once per active institute database;
   - the WhatsApp webhook is applied in each;
   - the payment and recharge webhooks and the render worker stop at the institute that owns the order or job.
5. **Commands**:
   - `npm run db:migrate` migrates the control database, then every active or suspended institute database in turn.
     It stops at the first failure and prints one line per database.
   - `npm run institute:create` (with `DB_ADMIN_URL`) makes the role and database, applies grants and migrations,
     loads presets, registers the institute last, then sets up the owner as before.
   - `institute:leave`, `institute:export` and `institute:erase` work in the institute's own database. Erasure then
     drops the database and its role and records it in the control database.
   - `npm run institute:databases -- --backup-urls <backup_reader URL>` prints `BACKUP_DATABASE_URLS` for the
     existing backup script, one dump per database (ADR-0061).
6. **Tests** (`phase55.test.ts`): each institute's queries and transactions reach only its own database; the host
   picks the database; unknown and suspended institutes get no connection; an institute's role cannot connect to
   another's database or the control database; cron loops skip suspended institutes; migrate runs over every
   database.

## Consequences

- A person who works at two institutes has two logins, one in each database, in per-institute mode.
- Moving an existing shared deployment to per-institute mode is a one-time job per institute (export, create,
  import). It is not automated here; the switch is meant for new deployments or a planned move.
- Every institute database adds its own migrations run and backup file; `ops:check` and the restore drill go per
  database.
