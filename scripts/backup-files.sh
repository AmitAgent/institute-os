#!/usr/bin/env bash
# Nightly backup of the uploaded files (Phase 78, ADR-0090, docs/operations/backup-and-restore.md). The database dumps
# hold only the files' names and checksums; homework, bills, report cards and recordings are in the storage bucket.
#
#   FILES_SOURCE         rclone path of the app's bucket, read-only key, e.g. files:institute-files
#   FILES_BACKUP_REMOTE  where the copy goes, in ANOTHER account: an rclone `crypt` remote, so it is encrypted before
#                        it leaves the server, e.g. files-backup:
#   BACKUP_LOCAL_DIR     the success marker for `npm run ops:check` goes here (default /var/backups/institute-os)
#   FILES_KEEP_DELETED   days a file deleted from the app stays in the backup (default 30)
#   FILES_MAX_DELETE     stop when more files than this vanished since last night (default 500): a wiped or
#                        misconfigured bucket must never empty the backup
#
# Layout: <remote>/current/… mirrors the bucket; <remote>/deleted/<date>/… holds files removed from it. Exits non-zero
# on any failure so cron can alert. Prints counts, never file names.
set -Eeuo pipefail
umask 077

: "${FILES_SOURCE:?set FILES_SOURCE}"
: "${FILES_BACKUP_REMOTE:?set FILES_BACKUP_REMOTE}"
LOCAL_DIR="${BACKUP_LOCAL_DIR:-/var/backups/institute-os}"
KEEP="${FILES_KEEP_DELETED:-30}"
MAX_DELETE="${FILES_MAX_DELETE:-500}"
command -v rclone >/dev/null || { echo "missing tool: rclone" >&2; exit 2; }
[[ "$KEEP" =~ ^[0-9]+$ && "$MAX_DELETE" =~ ^[0-9]+$ ]] || { echo "FILES_KEEP_DELETED and FILES_MAX_DELETE must be numbers" >&2; exit 2; }

# "remote:" and "remote:path" both work.
under() { case "$1" in *:|*/) echo "$1$2" ;; *) echo "$1/$2" ;; esac; }
current="$(under "$FILES_BACKUP_REMOTE" current)"
deleted="$(under "$FILES_BACKUP_REMOTE" deleted)"
today="$(date -u +%Y-%m-%d)"
count() { rclone size --json "$1" 2>/dev/null | sed -n 's/.*"count": *\([0-9]*\).*/\1/p'; }

source_count="$(count "$FILES_SOURCE")"
[[ -n "$source_count" ]] || { echo "cannot read FILES_SOURCE" >&2; exit 1; }
backup_count="$(count "$current" || true)"; backup_count="${backup_count:-0}"
if [[ "$source_count" -eq 0 && "$backup_count" -gt 0 ]]; then
  echo "the bucket is empty but the backup has $backup_count files: nothing changed. Check the bucket first." >&2
  exit 1
fi

echo "[$(date -u +%FT%TZ)] $source_count files in the bucket, $backup_count in the backup"
# Keys are random and never reused, so a file never changes: size is enough to know it was copied.
rclone sync "$FILES_SOURCE" "$current" --size-only --backup-dir "$(under "$deleted" "$today")" \
  --max-delete "$MAX_DELETE" --log-level ERROR
rclone check "$FILES_SOURCE" "$current" --size-only --one-way --log-level CRITICAL

# Files deleted from the app (or erased with an institute that left) leave the backup after KEEP days.
cutoff="$(date -u -d "$KEEP days ago" +%Y-%m-%d 2>/dev/null || date -u -v-"$KEEP"d +%Y-%m-%d)"
# (There is no `deleted` folder until the first one.)
{ rclone lsf --dirs-only "$deleted" 2>/dev/null || true; } | tr -d / | while read -r day; do
  if [[ "$day" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ && "$day" < "$cutoff" ]]; then rclone purge "$(under "$deleted" "$day")"; fi
done

mkdir -p "$LOCAL_DIR"
date -u +%FT%TZ > "$LOCAL_DIR/files-backup.ok"
echo "[$(date -u +%FT%TZ)] files backup done: $(count "$current") files"
