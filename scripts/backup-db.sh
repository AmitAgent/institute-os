#!/usr/bin/env bash
# Nightly encrypted backup of every Institute OS database (ADR-0061, docs/operations/backup-and-restore.md).
#
#   BACKUP_DATABASE_URLS  space-separated PostgreSQL URLs (read-only role); one per institute after Phase 55
#   BACKUP_AGE_RECIPIENT  age public key (age1...). The private key is NEVER on this server.
#   BACKUP_LOCAL_DIR      where encrypted dumps are kept on the server (default /var/backups/institute-os)
#   BACKUP_REMOTE         rclone destination for the off-site copy, e.g. backup:institute-os-backups (optional only
#                         for local testing: without it the script warns that 3-2-1 is not met)
#   BACKUP_KEEP_DAILY     daily copies to keep (default 30); the copy made on the 1st of a month is kept 12 months
#
# Exits non-zero on any failure so cron can alert. Never prints database passwords.
set -Eeuo pipefail
umask 077

: "${BACKUP_DATABASE_URLS:?set BACKUP_DATABASE_URLS}"
: "${BACKUP_AGE_RECIPIENT:?set BACKUP_AGE_RECIPIENT (age public key)}"
LOCAL_DIR="${BACKUP_LOCAL_DIR:-/var/backups/institute-os}"
KEEP_DAILY="${BACKUP_KEEP_DAILY:-30}"
REMOTE="${BACKUP_REMOTE:-}"

# sha256sum on Linux, shasum -a 256 on macOS.
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | awk '{print $1}'; }
for tool in pg_dump psql age; do
  command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 2; }
done
[[ "$BACKUP_AGE_RECIPIENT" == age1* ]] || { echo "BACKUP_AGE_RECIPIENT must be an age public key (age1...)" >&2; exit 2; }
if [[ -n "$REMOTE" ]]; then command -v rclone >/dev/null || { echo "missing tool: rclone" >&2; exit 2; }; fi

stamp="$(date -u +%Y-%m-%dT%H%MZ)"
kind="daily"; [[ "$(date -u +%d)" == "01" ]] && kind="monthly"
mkdir -p "$LOCAL_DIR/daily" "$LOCAL_DIR/monthly"

# The database name from a URL, without credentials: postgresql://u:p@h:5432/name?x=y -> name
db_name() { local u="${1%%\?*}"; echo "${u##*/}"; }

failed=0
for url in $BACKUP_DATABASE_URLS; do
  name="$(db_name "$url")"
  [[ "$name" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "skip: unexpected database name" >&2; failed=1; continue; }
  # pg_dump must have the same major version as the server: a newer pg_dump writes settings an older server cannot
  # restore (for example `transaction_timeout` from PostgreSQL 17+ into a 16 server).
  server_major="$(psql "$url" -qAtX -c 'show server_version_num' 2>/dev/null | cut -c1-2 || true)"
  client_major="$(pg_dump --version | grep -oE '[0-9]+' | head -1)"
  if [[ -z "$server_major" ]]; then echo "cannot reach $name" >&2; failed=1; continue; fi
  if [[ "$server_major" != "$client_major" ]]; then
    echo "version mismatch for $name: server is PostgreSQL $server_major, pg_dump is $client_major." >&2
    echo "  Use pg_dump $server_major (macOS: brew install postgresql@$server_major and put its bin first in PATH)." >&2
    failed=1; continue
  fi
  out="$LOCAL_DIR/$kind/${name}__${stamp}.dump.age"
  tmp="$out.partial"
  echo "[$(date -u +%FT%TZ)] backing up $name ($kind)"
  # Dump straight into age: the plain dump never touches the disk. backup_reader is bound by row-level security
  # (ADR-0085): it reads every institute's rows by asking for all of them.
  if PGOPTIONS="-c app.all_tenants=on" pg_dump --enable-row-security --format=custom --compress=6 --no-owner --no-privileges "$url" \
      | age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" --output "$tmp"; then
    [[ -s "$tmp" ]] || { echo "empty backup for $name" >&2; rm -f "$tmp"; failed=1; continue; }
    mv "$tmp" "$out"
    sha256 "$out" > "$out.sha256"
    echo "  wrote $(basename "$out") ($(du -h "$out" | cut -f1))"
    if [[ -n "$REMOTE" ]]; then
      rclone copyto --immutable "$out" "$REMOTE/$kind/$(basename "$out")"
      rclone copyto --immutable "$out.sha256" "$REMOTE/$kind/$(basename "$out").sha256"
      echo "  uploaded off-site"
    fi
  else
    echo "backup FAILED for $name" >&2
    rm -f "$tmp"
    failed=1
  fi
done

# Retention: newest KEEP_DAILY daily files per database, 12 monthly.
prune() { # dir keep
  local dir="$1" keep="$2"
  local f names=()
  for f in "$dir"/*.dump.age; do [[ -e "$f" ]] && names+=("$(basename "${f%%__*}")"); done
  [[ ${#names[@]} -eq 0 ]] && return 0
  for name in $(printf '%s\n' "${names[@]}" | sort -u); do
    ls -1 "$dir"/"${name}"__*.dump.age | sort -r | tail -n +"$((keep + 1))" | while read -r old; do
      rm -f "$old" "$old.sha256"
      [[ -n "$REMOTE" ]] && rclone deletefile "$REMOTE/$(basename "$dir")/$(basename "$old")" 2>/dev/null || true
      [[ -n "$REMOTE" ]] && rclone deletefile "$REMOTE/$(basename "$dir")/$(basename "$old").sha256" 2>/dev/null || true
    done
  done
}
prune "$LOCAL_DIR/daily" "$KEEP_DAILY"
prune "$LOCAL_DIR/monthly" 12

[[ -z "$REMOTE" ]] && echo "WARNING: BACKUP_REMOTE not set: no off-site copy (3-2-1 not met)" >&2
if [[ "$failed" -ne 0 ]]; then echo "one or more backups FAILED" >&2; exit 1; fi
echo "[$(date -u +%FT%TZ)] all backups done"
