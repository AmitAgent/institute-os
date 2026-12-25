# Backup, restore and incident runbook

Setting up a new server from nothing: `server-setup.md` gives the order; this file has the details.

Decisions: ADR-0061, ADR-0090. Keep this file short and true; update the "last good drill" line every month.

**Last good restore drill:** 2026-12-18 (local dev database, PostgreSQL 16, age post-quantum key)

## One-time setup

1. Install tools on the server and on the owner's laptop: `pg_dump`/`pg_restore`/`psql` (same major version as the
   server), `age`, and `rclone`.
   - macOS: `brew install libpq age rclone`
   - Ubuntu: `sudo apt install postgresql-client rclone`, and **age 1.3 or newer from its GitHub releases**, because
     the apt package is older and cannot encrypt to post-quantum keys (`age1pq1...`), which `age-keygen` 1.4 makes by
     default:
     ```bash
     curl -fsSL -o /tmp/age.tgz https://github.com/FiloSottile/age/releases/latest/download/age-v1.4.0-linux-amd64.tar.gz
     sudo tar -xzf /tmp/age.tgz -C /usr/local/bin --strip-components=1 age/age age/age-keygen
     age --version
     ```
     Test once on the server that `echo test | age -r "$BACKUP_AGE_RECIPIENT" > /dev/null` works.
     **The PostgreSQL client tools must have the same major version as the server** (for example 16 with 16). The
     scripts check this and stop with a clear message. On macOS: `brew install postgresql@16` and put
     `/opt/homebrew/opt/postgresql@16/bin` first in `PATH`; on Ubuntu install `postgresql-client-16`.
2. **Make the backup key pair on the owner's laptop, never on the server:**
   ```bash
   age-keygen -o institute-os-backup.key
   # Prints: Public key: age1...
   ```
   Store `institute-os-backup.key` in a password manager **and** on paper in a safe place. Without it, backups cannot
   be read. Copy only the `age1...` public key to the server.
3. **Off-site storage:** a private bucket (for example Cloudflare R2 or Backblaze B2) in an account separate from the
   server, with two-factor login. Configure it once with `rclone config` as a remote named `backup`.
4. **Read-only database role for backups:** `backup_reader`, made by `npm run db:roles` with the app's other roles
   (see `docs/operations/database-security.md`). It reads every table, including those later migrations add, and
   cannot write anything.
5. **Server environment** (in the host's settings or `/etc/institute-os/backup.env`, mode 600, never in Git). Every line needs
   `export`, or the scripts do not see it:
   ```bash
   export BACKUP_DATABASE_URLS="postgresql://backup_reader:...@localhost:5432/institute_os"
   export BACKUP_AGE_RECIPIENT="age1..."          # the public key from step 2
   export BACKUP_REMOTE="backup:institute-os-backups"
   export BACKUP_LOCAL_DIR="/var/backups/institute-os"
   ```
   `BACKUP_DATABASE_URLS` takes several URLs separated by spaces. With `DATABASE_MODE=per_institute` there is one per
   institute plus the control database: `npm run institute:databases -- --backup-urls <backup_reader URL>` prints them.
   **Run it again after every `institute:create`.**
6. **Cron:** copy `config/server/institute-os.cron` to `/etc/cron.d/institute-os` and set the addresses and paths. It
   runs the database and files backups every night, a files restore check every Sunday, and `ops:check` every 10
   minutes. Every line mails on failure.

7. **Check the setup** before the first night, and after any change:
   ```bash
   . /etc/institute-os/backup.env && /opt/institute-os/scripts/backup-preflight.sh
   ```
   It checks the tools and versions, that only the public key is on the server, that every database is reachable
   with a read-only role, that the local folder is private, that the off-site remote takes a file, and that the
   failure mail can be sent. Then run `backup-db.sh` once by hand.
8. **Missed nights:** with `BACKUP_LOCAL_DIR` set in the environment of `npm run ops:check`, it alerts
   `backup_missing` or `backup_stale` (newest backup older than 26 hours), so a silently broken cron is noticed.

## Uploaded files (Phase 78)

Homework, bills, report cards and recordings are in the storage bucket, not in PostgreSQL.

1. `rclone config` on the server: a remote `files` for the app's bucket with a **read-only** key, and a `crypt` remote
   `files-backup` on top of a bucket in **another account**. Keep both crypt passwords in the password manager and on
   paper: without them the copy cannot be read.
2. Add to `/etc/institute-os/backup.env`:
   ```bash
   export FILES_SOURCE="files:institute-files"
   export FILES_BACKUP_REMOTE="files-backup:"
   ```
3. Run `scripts/backup-files.sh`, then `FILES_SAMPLE=0 scripts/files-restore-check.sh` (every file) once by hand.

A file deleted from the app stays in the backup for 30 days. To bring one back, `rclone copyto` it from
`files-backup:current/<key>` or `files-backup:deleted/<date>/<key>` to the bucket under the same key.

## Point-in-time recovery (Phase 78)

The nightly dump alone can lose almost a day. pgBackRest archives the write-ahead log at least every 5 minutes.

1. `sudo apt install pgbackrest`; fill in `config/server/pgbackrest.conf.example` as `/etc/pgbackrest/pgbackrest.conf`
   and the three lines it names in `postgresql.conf`; restart PostgreSQL.
2. As `postgres`: `pgbackrest --stanza=institute-os stanza-create`, `… check`, then `… --type=full backup`.
3. `npm run ops:check` alerts `wal_archive_off` or `wal_archive_failing`. With a managed database that has its own
   point-in-time recovery, switch that on and set `PITR_MANAGED=true` for `ops:check`.

**To go back to a moment** (for example 10:42, just before a mistake), into a spare folder, with the live server still
running:

```bash
sudo -u postgres pgbackrest --stanza=institute-os --pg1-path=/var/lib/postgresql/pitr --type=time \
  "--target=2027-01-05 10:42:00+05:30" --target-action=promote --archive-mode=off restore
# set another port in /var/lib/postgresql/pitr/postgresql.conf, then start it with pg_ctl
```

For one institute, dump it from that copy (`pg_dump --format=custom -p <port> io_<slug>`) and continue below.

## Restoring one institute (per_institute mode)

```bash
npm run institute:restore -- --slug <slug> --file <decrypted dump>                       # beside the live one: look
npm run institute:restore -- --slug <slug> --file <decrypted dump> --swap --confirm <slug>
npm run db:migrate                                                                      # the backup may be older
```

It refuses a dump that holds another institute, never touches the other institutes, and keeps the replaced database as
`io_<slug>_old_<time>`. Drop that by hand once the institute has agreed that the restored data is right. Work done
after the backup is only in the old one.

## Prove the alert works

Once after setup and after any change to mail: put a wrong `BACKUP_REMOTE` in the environment for one run of the cron
line, and see the mail arrive at both addresses. Write the date in the go-live checklist.

## Every month: restore drill (about 15 minutes)

On the owner's laptop, with a local PostgreSQL running:

```bash
BACKUP_REMOTE="backup:institute-os-backups" \
BACKUP_AGE_KEY_FILE="$HOME/secure/institute-os-backup.key" \
DRILL_ADMIN_URL="postgresql://postgres@localhost:5432/postgres" \
./scripts/restore-drill.sh
```

It downloads the newest backup of each database, decrypts it, restores it into a throwaway database, prints row counts
(institutes, students, invoices, payments, marks, attendance) and drops the throwaway database. If the counts look
right, write today's date in **Last good restore drill** above. If anything fails, fixing backups comes before any new
feature.

## Restoring for real

1. Stop the app (maintenance page) so nothing writes while you restore.
2. Download and decrypt the chosen backup on a trusted machine (`restore-drill.sh` with `DRILL_KEEP=1` keeps the
   restored database for inspection).
3. Restore into a **new** database name, check it, then point the app at it. Never restore over the only copy.
4. Tell the affected institutes what happened and what period of data, if any, was lost.

## If data may have leaked

Do these in order, the same hour:

1. **Contain:** rotate the database passwords, `AUTH_SECRET`, `CARRYON_TOKEN_KEY`, `INSTITUTE_SECRETS_KEY`, storage and WhatsApp keys; revoke
   suspicious sessions; close any open port or public link.
2. **Find out:** what was exposed, which institutes, since when (server logs, database logs, `audit_logs`, the
   storage bucket's access logs). Write everything down with times.
3. **Tell:** the affected institutes, honestly and quickly. Report to the Data Protection Board and inform affected
   people as the DPDP Act and its rules require; get legal advice the same day.
4. **Recover and fix:** restore if anything was lost, fix the cause, add a test or check so it cannot happen again,
   and write a short incident note in `docs/operations/incidents/`.
