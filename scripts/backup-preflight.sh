#!/usr/bin/env bash
# Checks the backup setup on the server before the first nightly run, and after any change (Phase 53, ADR-0061,
# docs/operations/backup-and-restore.md). Reads the same variables as backup-db.sh. Prints PASS/FAIL per check and
# exits non-zero if anything fails. Never prints passwords or keys; writes nothing except a test file it removes.
#
#   . /etc/institute-os/backup.env && ./scripts/backup-preflight.sh
set -uo pipefail
umask 077

fails=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; fails=$((fails + 1)); }

LOCAL_DIR="${BACKUP_LOCAL_DIR:-/var/backups/institute-os}"
REMOTE="${BACKUP_REMOTE:-}"

for tool in pg_dump psql age rclone; do
  if command -v "$tool" >/dev/null; then pass "tool $tool found"; else fail "tool $tool missing"; fi
done

# 1. The public key only: the private key must never be on this server.
if [[ "${BACKUP_AGE_RECIPIENT:-}" == age1* ]]; then pass "BACKUP_AGE_RECIPIENT is an age public key"
else fail "BACKUP_AGE_RECIPIENT must be an age public key (age1...)"; fi
if [[ -n "${BACKUP_AGE_KEY_FILE:-}" ]]; then fail "BACKUP_AGE_KEY_FILE is set: the private key belongs on the owner's laptop, not here"
else pass "no private key variable on this server"; fi
if command -v age >/dev/null && [[ "${BACKUP_AGE_RECIPIENT:-}" == age1* ]]; then
  if echo preflight | age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" >/dev/null 2>&1; then pass "age can encrypt to the recipient"
  else fail "age cannot encrypt to the recipient (post-quantum keys need age 1.3 or newer)"; fi
fi

# 2. Every database: reachable, same major version as pg_dump, and the role only reads.
if [[ -z "${BACKUP_DATABASE_URLS:-}" ]]; then fail "BACKUP_DATABASE_URLS is not set"; fi
client_major="$(pg_dump --version 2>/dev/null | grep -oE '[0-9]+' | head -1)"
for url in ${BACKUP_DATABASE_URLS:-}; do
  u="${url%%\?*}"; name="${u##*/}"
  row="$(psql "$url" -qAtX -F '|' -c "select current_setting('server_version_num')::int / 10000, r.rolsuper,
      coalesce(has_table_privilege(current_user, 'public.tenants', 'INSERT'), false),
      coalesce(has_table_privilege(current_user, 'public.tenants', 'SELECT'), false)
    from pg_roles r where r.rolname = current_user" 2>/dev/null)"
  if [[ -z "$row" ]]; then fail "$name: cannot connect"; continue; fi
  IFS='|' read -r server_major superuser can_insert can_select <<<"$row"
  if [[ "$server_major" == "$client_major" ]]; then pass "$name: PostgreSQL $server_major matches pg_dump"
  else fail "$name: server is PostgreSQL $server_major, pg_dump is $client_major"; fi
  if [[ "$superuser" == "f" && "$can_insert" == "f" && "$can_select" == "t" ]]; then pass "$name: role only reads"
  else fail "$name: the backup role must be read-only (backup_reader from npm run db:roles)"; fi
  # A whole dump, thrown away: a missing grant would otherwise show only at night.
  if PGOPTIONS="-c app.all_tenants=on" pg_dump --enable-row-security --format=custom "$url" >/dev/null 2>&1; then pass "$name: can be dumped completely"
  else fail "$name: pg_dump fails for this role (run npm run db:roles again)"; fi
done

# 3. Local copies: a private directory.
if mkdir -p "$LOCAL_DIR/daily" "$LOCAL_DIR/monthly" 2>/dev/null && touch "$LOCAL_DIR/.preflight" 2>/dev/null; then
  rm -f "$LOCAL_DIR/.preflight"
  mode="$(stat -c '%a' "$LOCAL_DIR" 2>/dev/null || stat -f '%Lp' "$LOCAL_DIR")"
  if [[ "$mode" == "700" ]]; then pass "$LOCAL_DIR is writable and private (700)"
  else fail "$LOCAL_DIR has mode $mode: run chmod 700 $LOCAL_DIR"; fi
else fail "$LOCAL_DIR is not writable"; fi

# 4. Off-site copy: the remote answers and takes a file; immutable uploads mean it cannot be overwritten from here.
if [[ -z "$REMOTE" ]]; then fail "BACKUP_REMOTE is not set: no off-site copy (3-2-1 not met)"
elif command -v rclone >/dev/null; then
  probe="preflight/$(date -u +%Y%m%dT%H%M%SZ)-$$.txt"
  if echo preflight | rclone rcat "$REMOTE/$probe" 2>/dev/null; then
    pass "off-site remote accepts uploads"
    rclone deletefile "$REMOTE/$probe" 2>/dev/null || echo "note  could not delete $probe (fine if the bucket keeps files locked)"
  else fail "cannot upload to $REMOTE (rclone config, credentials or bucket)"; fi
fi

# 5. Uploaded files (Phase 78): the bucket can be read, and the copy is encrypted.
if [[ -z "${FILES_SOURCE:-}" || -z "${FILES_BACKUP_REMOTE:-}" ]]; then fail "FILES_SOURCE and FILES_BACKUP_REMOTE are not set: uploaded files are not backed up"
elif command -v rclone >/dev/null; then
  if rclone lsf --max-depth 1 "$FILES_SOURCE" >/dev/null 2>&1; then pass "the files bucket can be read"
  else fail "cannot read FILES_SOURCE"; fi
  kind="$(rclone config show "${FILES_BACKUP_REMOTE%%:*}" 2>/dev/null | sed -n 's/^type *= *//p')"
  if [[ "$kind" == "crypt" ]]; then pass "the files copy is encrypted (rclone crypt)"
  else fail "FILES_BACKUP_REMOTE must be an rclone crypt remote, so files are encrypted before they leave"; fi
fi

# 6. Mail for the failure alert in the cron line.
if command -v mail >/dev/null; then pass "mail command found for the failure alert"
else fail "mail command missing: the cron line's failure alert cannot be sent"; fi

echo
if [[ "$fails" -eq 0 ]]; then echo "Backup setup OK. Next: run backup-db.sh once by hand, then restore-drill.sh on the owner's laptop."
else echo "$fails check(s) failed."; exit 1; fi
