# ADR-0061: Data safety — no leak, no loss

- **Status:** Accepted
- **Date:** 2026-12-18
- **Builds on:** ADR-0002 (database conventions), ADR-0003 (tenant resolution), ADR-0005 (permissions), README §31.6

## Context

Institute OS will hold children's names, parents' phone numbers, fees, attendance and marks for many institutes, first
in Haryana and then across Bihar. If the app goes down, we restart it and nobody loses anything. If the database **leaks**
or is **lost**, families and institutes are hurt and the trust we are building is gone. India's Digital Personal Data
Protection Act, 2023 also makes whoever holds this data responsible for reasonable security safeguards and for
reporting breaches.

Today the app is careful inside (hashed passwords, encrypted YouTube tokens, phone numbers only with
`assistant.contacts`, audit logs, the model never sees institute data, one database shared by institutes and separated
by `tenant_id` in every row and every foreign key). What is missing is everything **around** the database: backups,
restore tests, network rules, least-privileged database users, and a plan for the bad day.

## Decision

Two separate goals, each with its own rules.

### 1. No loss

1. **3-2-1 backups.** Three copies (live database, server-side dump, off-site copy), on two kinds of storage, one off
   the server and in a different provider account from the server.
2. **Daily logical backup** of every institute database with `pg_dump --format=custom`, from `scripts/backup-db.sh`,
   run by cron at night (institute time).
3. **Encrypted before it leaves the server** with [`age`](https://age-encryption.org) to a **public key**. The private
   key is kept offline by the owner (password manager plus a printed copy), never on the server. A stolen backup
   bucket or a stolen server does not expose any data.
4. **Retention:** 30 daily and 12 monthly copies. Older copies are deleted by the script.
5. **Restore drill every month** with `scripts/restore-drill.sh`: download the latest backup, decrypt it on the
   owner's machine, restore it into a throwaway database, and check that row counts are sane. A backup that was never
   restored is not counted as a backup. The date of the last good drill is written in the runbook.
6. **Recovery targets** for the pilot: lose at most 24 hours of data (RPO), be back within 4 hours (RTO). Point-in-time
   recovery (WAL archiving or a managed database with PITR) lowers RPO to minutes before the third paying institute.
7. A failed backup is **loud**: the script exits non-zero and the cron job mails or messages the owner.

### 2. No leak

1. **The database is never on the public internet.** It listens on localhost or a private network only; the firewall
   blocks 5432 from outside. Remote admin goes through SSH.
2. **TLS everywhere:** HTTPS on every institute domain; `sslmode=verify-full` when the app and database are on
   different machines.
3. **Least privilege.** The app connects as a role that can read and write rows but cannot create, alter or drop
   tables. Migrations run as a separate owner role, only during deploys. Backups use a read-only role.
4. **Secrets** live only in the host's environment settings, never in Git. They are rotated when anyone with access
   leaves, and immediately after any suspected leak.
5. **Two-factor login** on every account that can reach the data: hosting, database provider, backup storage, domain
   registrar, GitHub, and the owner's email.
6. **Collect less.** No Aadhaar or bank numbers in the app. Exports and bulk downloads are audit-logged.
7. **A second lock inside the database** (Phase 56): PostgreSQL Row-Level Security keyed on the request's tenant, so a
   bug in one query cannot return another institute's rows.

### 3. One database per institute (Phase 55)

Each institute gets its own PostgreSQL database (on the same PostgreSQL server at first) and its own database role
that can open only that database. A small control database maps domain → institute → database. Requests already
resolve the institute from the host (ADR-0003); the database connection is chosen from that, so services keep calling
`getDb()`. Benefits: the strongest separation, per-institute backup and restore, and a clean hand-over of an
institute's data if it leaves. The `tenant_id` columns stay as defence in depth.

### 4. The bad day

The runbook (`docs/operations/backup-and-restore.md`) has the incident steps: contain (rotate secrets, block access),
find out what was exposed (logs, audit log), tell the affected institutes honestly and quickly, report as the DPDP Act
requires, restore if data was lost, fix the cause, write it down.

## Consequences

- A few rupees a month for backup storage and an hour a month for the restore drill. Both are cheaper than one lost
  database.
- The private backup key is a single point of failure for **recovery**: losing it makes every backup unreadable. It
  must be stored in two safe places.
- Database-per-institute adds work to migrations, background jobs and cross-institute reports (Phase 55).
- Legal duties are summarised here for engineering, not as legal advice; a lawyer or CA who knows the DPDP Act should
  review the customer agreement and privacy policy before more institutes join.
