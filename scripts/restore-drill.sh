#!/usr/bin/env bash
# Monthly restore drill (ADR-0061): proves the newest backups can actually be restored. Run on the OWNER'S machine,
# which holds the private age key; never on the app server.
#
#   BACKUP_AGE_KEY_FILE  path to the private key made with age-keygen
#   DRILL_ADMIN_URL      a local PostgreSQL admin URL used to create and drop the throwaway database
#   BACKUP_REMOTE        rclone source of the off-site copy (e.g. backup:institute-os-backups), or
#   BACKUP_LOCAL_DIR     a local folder with daily/ and monthly/ (for testing)
#   DRILL_DATABASE       optional: only drill this database name
#   DRILL_KEEP=1         keep the restored database for inspection instead of dropping it
set -Eeuo pipefail
umask 077

: "${BACKUP_AGE_KEY_FILE:?set BACKUP_AGE_KEY_FILE}"
: "${DRILL_ADMIN_URL:?set DRILL_ADMIN_URL}"
# sha256sum on Linux, shasum -a 256 on macOS.
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | awk '{print $1}'; }
for tool in age pg_restore psql; do command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 2; }; done

# pg_restore must have the same major version as the drill server (see backup-db.sh).
drill_major="$(psql "$DRILL_ADMIN_URL" -qAtX -c 'show server_version_num' | cut -c1-2)"
restore_major="$(pg_restore --version | grep -oE '[0-9]+' | head -1)"
if [[ "$drill_major" != "$restore_major" ]]; then
  echo "version mismatch: drill server is PostgreSQL $drill_major, pg_restore is $restore_major." >&2
  echo "  Use pg_restore $drill_major (macOS: brew install postgresql@$drill_major and put its bin first in PATH)." >&2
  exit 2
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Fetch the newest daily backup of each database.
if [[ -n "${BACKUP_REMOTE:-}" ]]; then
  command -v rclone >/dev/null || { echo "missing tool: rclone" >&2; exit 2; }
  listing="$(rclone lsf "$BACKUP_REMOTE/daily" --include '*.dump.age' | sort -r)"
  fetch() { rclone copyto "$BACKUP_REMOTE/daily/$1" "$work/$1"; rclone copyto "$BACKUP_REMOTE/daily/$1.sha256" "$work/$1.sha256"; }
else
  : "${BACKUP_LOCAL_DIR:?set BACKUP_REMOTE or BACKUP_LOCAL_DIR}"
  listing="$(for f in "$BACKUP_LOCAL_DIR"/daily/*.dump.age; do [[ -e "$f" ]] && basename "$f"; done | sort -r)"
  fetch() { cp "$BACKUP_LOCAL_DIR/daily/$1" "$BACKUP_LOCAL_DIR/daily/$1.sha256" "$work/"; }
fi
[[ -n "$listing" ]] || { echo "no backups found" >&2; exit 1; }

failed=0
for name in $(echo "$listing" | sed 's/__.*//' | sort -u); do
  [[ -n "${DRILL_DATABASE:-}" && "$name" != "$DRILL_DATABASE" ]] && continue
  file="$(echo "$listing" | grep "^${name}__" | head -1)"
  echo "== $name: $file"
  fetch "$file"
  if [[ "$(sha256 "$work/$file")" != "$(cat "$work/$file.sha256")" ]]; then
    echo "   checksum MISMATCH" >&2; failed=1; continue
  fi
  age --decrypt --identity "$BACKUP_AGE_KEY_FILE" --output "$work/$name.dump" "$work/$file"
  drill="drill_${name}_$(date +%Y%m%d%H%M%S)"
  drill="${drill:0:63}"
  psql "$DRILL_ADMIN_URL" -qv ON_ERROR_STOP=1 -c "CREATE DATABASE \"$drill\""
  drill_url="${DRILL_ADMIN_URL%/*}/$drill"
  if pg_restore --no-owner --no-privileges --exit-on-error --dbname "$drill_url" "$work/$name.dump"; then
    echo "   restored into $drill; row counts:"
    psql "$drill_url" -qAt -F ' ' -c "
      select 'institutes', count(*) from tenants
      union all select 'students', count(*) from students
      union all select 'invoices', count(*) from fee_invoices
      union all select 'payments', count(*) from payments
      union all select 'marks', count(*) from marks
      union all select 'attendance', count(*) from attendance_records
      union all select 'audit_logs', count(*) from audit_logs" | sed 's/^/     /'
    newest="$(psql "$drill_url" -qAt -c "select max(created_at) from audit_logs")"
    echo "   newest audit entry: ${newest:-none} (shows how fresh the backup is)"
  else
    echo "   restore FAILED" >&2; failed=1
  fi
  rm -f "$work/$name.dump"
  if [[ "${DRILL_KEEP:-0}" == "1" ]]; then
    echo "   kept $drill for inspection (drop it when done)"
  else
    psql "$DRILL_ADMIN_URL" -qc "DROP DATABASE IF EXISTS \"$drill\" WITH (FORCE)"
  fi
done

if [[ "$failed" -ne 0 ]]; then echo "DRILL FAILED: fix backups before anything else" >&2; exit 1; fi
echo "Drill passed. Write today's date in docs/operations/backup-and-restore.md."
