# Backup, restore and incident runbook

Decision: ADR-0061. Keep this file short and true; update the "last good drill" line every month.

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
4. **Read-only database role for backups:**
   ```sql
   CREATE ROLE backup_reader LOGIN PASSWORD '<random 32+ chars>';
   GRANT pg_read_all_data TO backup_reader;   -- PostgreSQL 14+
   ```
5. **Server environment** (in the host's settings or `/etc/institute-os/backup.env`, mode 600, never in Git):
   ```bash
   BACKUP_DATABASE_URLS="postgresql://backup_reader:...@localhost:5432/institute_os"
   BACKUP_AGE_RECIPIENT="age1..."          # the public key from step 2
   BACKUP_REMOTE="backup:institute-os-backups"
   BACKUP_LOCAL_DIR="/var/backups/institute-os"
   ```
   `BACKUP_DATABASE_URLS` takes several URLs separated by spaces: after Phase 55 there is one per institute.
6. **Nightly cron** (02:30 institute time), mailing the owner on failure:
   ```cron
   30 2 * * * . /etc/institute-os/backup.env && /opt/institute-os/scripts/backup-db.sh >> /var/log/institute-os-backup.log 2>&1 || echo "Institute OS backup FAILED $(date)" | mail -s "BACKUP FAILED" owner@example.in
   ```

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

1. **Contain:** rotate the database passwords, `AUTH_SECRET`, `CARRYON_TOKEN_KEY`, storage and WhatsApp keys; revoke
   suspicious sessions; close any open port or public link.
2. **Find out:** what was exposed, which institutes, since when (server logs, database logs, `audit_logs`, the
   storage bucket's access logs). Write everything down with times.
3. **Tell:** the affected institutes, honestly and quickly. Report to the Data Protection Board and inform affected
   people as the DPDP Act and its rules require; get legal advice the same day.
4. **Recover and fix:** restore if anything was lost, fix the cause, add a test or check so it cannot happen again,
   and write a short incident note in `docs/operations/incidents/`.
