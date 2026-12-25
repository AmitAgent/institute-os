# ADR-0090: Files backup, point-in-time recovery and restoring one institute

- **Status:** Accepted
- **Date:** 2026-12-25
- **Builds on:** ADR-0061 (backups), ADR-0083 (roles), ADR-0086 (one database per institute)

## Context

Phase 78 closes the gaps left before real student data: uploaded files had no backup, a nightly dump can lose a day of
work, one institute could not be restored without the others, and several provider scripts did not work in
`per_institute` mode. The first full drill also showed that `backup_reader` could not dump a database whose
migrations ran after `db:roles`, which is every new one: it had no rights on the migration journal's schema and
sequence.

## Decision

1. **New institutes on servers get their own database.** On staging and production `institute:create` refuses
   `DATABASE_MODE=single` unless `--shared-database` is given. `single` stays the default for development.
2. **Provider scripts follow the mode** (`scripts/lib/institute-db.ts`): `maintenance`, `access`, `create-owner`,
   `growth:rubrics`, `support`, `costs`, `attendance:timing` and `ops:check` open the institute's own database, or
   each one in turn.
3. **`backup_reader` is given the journal** (schema, table, sequence), also by default privileges for what the migrator
   creates later. `backup-preflight.sh` now makes a complete dump and throws it away.
4. **Uploaded files:** `backup-files.sh` mirrors the bucket every night to an `rclone crypt` remote in another account.
   Deleted files stay 30 days, then leave the backup too, so an erased institute's files do not live on. An empty
   bucket, or more than 500 deletions in a night, stops the run. `files-restore-check.sh` restores files and compares
   them with the SHA-256 the database recorded at upload.
5. **Point-in-time recovery with pgBackRest,** a standard tool, not our own scripts: the write-ahead log is archived at
   least every 5 minutes, encrypted. The nightly `age` dumps stay as a second, independent copy. A managed database
   with its own point-in-time recovery sets `PITR_MANAGED=true` instead.
6. **`institute:restore`** puts one institute's dump in a new database, checks that it holds only that institute, sets
   its roles and, with `--swap`, renames it into place. The database it replaces is kept.
7. **Alerts** in `ops:check`: role, backup, files backup, archived log; per institute: jobs and queue.

## Consequences

- pgBackRest restores the whole server to a moment. For one institute: restore the server's copy to a spare folder,
  dump that institute from it, then `institute:restore`. The runbook has the commands.
- The `crypt` password and the pgBackRest passphrase are on the server, unlike the `age` private key. Whoever takes
  the server can already read the live data; the encryption protects the off-site copies.
- The setup on the real server, its cron and its alert mail can only be proven there (go-live S10 to S15).
