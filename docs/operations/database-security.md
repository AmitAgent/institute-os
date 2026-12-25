# Database security runbook

Decision: ADR-0083 (Phase 54). Do every step before real student data goes on a server; tick them in
`docs/manual-tests/go-live-checklist.md`.

## 1. Separate roles

| Role            | Who uses it                       | May                                                      |
| --------------- | --------------------------------- | -------------------------------------------------------- |
| `migrator`      | `npm run db:migrate`, deploy only | owns every table, sequence and function; changes schema  |
| `app_rw`        | the running app                   | read and write rows; no DDL, no TRUNCATE, no audit edits |
| `backup_reader` | `scripts/backup-db.sh`            | read only                                                |

Once per database, as a superuser or the database owner (passwords from `openssl rand -base64 32`, stored in the
password manager):

```bash
DB_ADMIN_URL="postgresql://postgres@localhost:5432/institute_os" \
APP_RW_PASSWORD="..." MIGRATOR_PASSWORD="..." BACKUP_READER_PASSWORD="..." \
npm run db:roles
```

It creates the roles if missing, hands every existing object to `migrator`, grants `app_rw` rows only and
`backup_reader` reads only, and sets default privileges so tables from later migrations get the same grants. It is
safe to run again (passwords left out are kept). Then:

- The app's environment: `DATABASE_URL` with `app_rw`. Nothing else.
- The deploy step's environment only: `MIGRATION_DATABASE_URL` with `migrator`, then `npm run db:migrate`. In staging
  and production migrations refuse to run without it, and the app refuses a `MIGRATION_DATABASE_URL` with the same
  user as `DATABASE_URL`.
- The backup environment: `BACKUP_DATABASE_URLS` with `backup_reader`.
- `npm run ops:check` on the server alerts `db_role_too_powerful` if the app's role is a superuser, can create in
  the schema, owns tables or can change the audit log.

The `CREATE ROLE ... PASSWORD` statements may appear in the PostgreSQL log if statement logging is on; turn it off for
the run or rotate afterwards.

## 2. Network

- The database listens on localhost or a private network only: `listen_addresses = 'localhost'` (or the private
  address) in `postgresql.conf`; `pg_hba.conf` allows only the app server's address, with `scram-sha-256`.
- Firewall on the database machine:
  ```bash
  sudo ufw default deny incoming
  sudo ufw allow OpenSSH
  sudo ufw allow 80,443/tcp            # only on the app machine
  sudo ufw enable
  sudo ufw status verbose              # 5432 must not be listed
  ```
  From another machine, `nc -zv <server> 5432` must fail.
- With Docker, publish the port to localhost only: `ports: ["127.0.0.1:5432:5432"]`.
- Administration over SSH (`ssh -L 5432:localhost:5432 server`), never an open port.
- On a managed database, use its IP allow-list with the app server's address only.

## 3. Encryption in transit

- App and database on different machines: both URLs end with `?sslmode=verify-full` (and `sslrootcert=` if the
  provider's CA is not in the system store). Staging and production refuse anything weaker for a remote host.
- HTTPS on every institute domain; `AUTH_BASE_URL` must be `https://` (already enforced).

## 4. Secrets

Only in the host's environment settings (or files with mode 600 owned by the service user), never in Git, never in a
chat or email. Rotate at once if one may have leaked, and once a year otherwise.

| Secret                                                          | How to rotate                                                                                                                                            | Effect                                                                                                                                                                                      |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app_rw` password                                               | `ALTER ROLE app_rw PASSWORD '...'` (or `db:roles` with `APP_RW_PASSWORD`), update `DATABASE_URL`, restart                                                | seconds of errors during the restart                                                                                                                                                        |
| `migrator`, `backup_reader` passwords                           | same, update the deploy or backup environment                                                                                                            | none for users                                                                                                                                                                              |
| `AUTH_SECRET`                                                   | new value, restart                                                                                                                                       | everyone signs in again; rate limits reset; **two-factor secrets are encrypted with it**: everyone with two-factor must be reset (`npm run access -- reset-two-factor`) and set it up again |
| `CARRYON_TOKEN_KEY`                                             | old value to `CARRYON_TOKEN_KEY_PREVIOUS`, new value set, restart; remove the previous once every channel refreshed                                      | none if done in this order                                                                                                                                                                  |
| `CRON_SECRET`, `WORKER_TOKEN`                                   | new value in the app and in the cron line or worker at the same time                                                                                     | missed runs until both match                                                                                                                                                                |
| An institute's WhatsApp, Razorpay or xAI keys                   | make a new key in that institute's console, `npm run service-accounts -- --tenant <slug> --set <service>`, then delete the old                           | none if the old key is deleted last                                                                                                                                                         |
| `INSTITUTE_SECRETS_KEY`                                         | move the old value to `INSTITUTE_SECRETS_KEY_PREVIOUS`, set a new one, restart, `npm run service-accounts -- --reseal`, remove the previous key, restart | none; if the key is lost, every institute's accounts must be entered again                                                                                                                  |
| The provider's own WhatsApp and Razorpay, S3, Google OAuth keys | make a new key in the provider's console, set it, restart, then delete the old                                                                           | none if the old key is deleted last                                                                                                                                                         |
| Backup age key                                                  | new key pair on the owner's laptop, new public key on the server; keep the old private key until its backups expire (12 months)                          | none                                                                                                                                                                                        |

After any rotation, write the date and which secret in the incident note or `STATUS.md` (never the value).

## 5. Accounts

Two-factor login, with recovery codes in the password manager, on: the hosting account, the database provider, the
backup storage account, the domain registrar, GitHub, and the owner's email (which can reset all the others).

## 6. Bulk exports

Every CSV export and the report-card zip is audit-logged with who, when, which report and range, and how many rows
(never the rows). Review `report.exported` entries in the audit log monthly.

## Row-level security (ADR-0085)

Under `app_rw`, every table with a `tenant_id` shows only the institute of the request's host. Cron, webhooks and
workers ask for all institutes explicitly. Checks after go-live:

```bash
# As app_rw, with no scope: must print 0.
psql "$DATABASE_URL" -Atc "select count(*) from students"
# Every tenant table has the policy: must print nothing.
psql "$MIGRATION_DATABASE_URL" -Atc "select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid
  where a.attname = 'tenant_id' and c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and not c.relrowsecurity"
```

A new table with a `tenant_id` enables the policy in its own migration (see ADR-0085).
