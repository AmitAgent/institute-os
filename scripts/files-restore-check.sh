#!/usr/bin/env bash
# Proves that backed-up files can be restored (Phase 78, ADR-0090): fetches files from the backup, decrypts them and
# compares their SHA-256 with the one the database recorded when each was uploaded. Weekly from cron with a sample, and
# with FILES_SAMPLE=0 (every file) as part of the monthly drill.
#
#   FILES_BACKUP_REMOTE   as in backup-files.sh
#   BACKUP_DATABASE_URLS  as in backup-db.sh (backup_reader)
#   FILES_SAMPLE          random files per database (default 50; 0 = all)
#   BACKUP_LOCAL_DIR      holds files-backup.ok: only files older than the last backup are expected in it
#
# Exits non-zero when a file is missing or different. Prints counts, never file names.
set -Eeuo pipefail
umask 077

: "${FILES_BACKUP_REMOTE:?set FILES_BACKUP_REMOTE}"
: "${BACKUP_DATABASE_URLS:?set BACKUP_DATABASE_URLS}"
SAMPLE="${FILES_SAMPLE:-50}"
[[ "$SAMPLE" =~ ^[0-9]+$ ]] || { echo "FILES_SAMPLE must be a number" >&2; exit 2; }
marker="${BACKUP_LOCAL_DIR:-/var/backups/institute-os}/files-backup.ok"
[[ -s "$marker" ]] || { echo "no files backup has finished yet ($marker)" >&2; exit 1; }
until="$(cat "$marker")"
[[ "$until" =~ ^[0-9TZ:-]+$ ]] || { echo "unexpected content in $marker" >&2; exit 1; }
for tool in rclone psql; do command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 2; }; done
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | awk '{print $1}'; }
case "$FILES_BACKUP_REMOTE" in *:|*/) current="${FILES_BACKUP_REMOTE}current" ;; *) current="$FILES_BACKUP_REMOTE/current" ;; esac

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
failed=0
for url in $BACKUP_DATABASE_URLS; do
  u="${url%%\?*}"; name="${u##*/}"
  limit=""; [[ "$SAMPLE" -gt 0 ]] && limit="limit $SAMPLE"
  # An hour's margin: a file uploaded while the backup ran may have missed it.
  if ! rows="$(PGOPTIONS="-c app.all_tenants=on" psql "$url" -qAtX -F ' ' -c "
      select storage_key, sha256 from stored_files
      where created_at < timestamptz '$until' - interval '1 hour' order by random() $limit")"; then
    echo "$name: cannot read the list of files" >&2; failed=1; continue
  fi
  ok=0; missing=0; different=0
  while read -r key sum; do
    [[ -n "$key" ]] || continue
    rm -f "$work/file"
    if ! rclone copyto "$current/$key" "$work/file" --log-level CRITICAL 2>/dev/null || [[ ! -f "$work/file" ]]; then missing=$((missing + 1))
    elif [[ "$(sha256 "$work/file")" == "$sum" ]]; then ok=$((ok + 1))
    else different=$((different + 1)); fi
  done <<<"$rows"
  echo "$name: $ok restored and identical, $missing missing, $different different"
  [[ "$missing" -eq 0 && "$different" -eq 0 ]] || failed=1
done
if [[ "$failed" -ne 0 ]]; then echo "FILES RESTORE CHECK FAILED" >&2; exit 1; fi
echo "Files restore check passed."
