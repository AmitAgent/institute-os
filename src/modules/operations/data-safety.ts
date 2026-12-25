import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db";

/**
 * Data-safety checks for `npm run ops:check` (Phases 53 and 54, ADR-0083). Counts and codes only, never names,
 * passwords or rows.
 */
export type DataSafetyAlert = {
  code:
    | "db_role_too_powerful"
    | "backup_stale"
    | "backup_missing"
    | "files_backup_missing"
    | "files_backup_stale"
    | "wal_archive_off"
    | "wal_archive_failing";
  message: string;
};

/**
 * The running app must connect as `app_rw`: no superuser, no CREATE in the schema, owns nothing, and cannot change
 * or delete audit rows. Any of those means DATABASE_URL still points at the owner or an admin.
 */
export async function databaseRoleIssues(db: Database): Promise<string[]> {
  const result = await db.execute<{
    superuser: boolean;
    create_role: boolean;
    create_db: boolean;
    bypass_rls: boolean;
    schema_create: boolean;
    owned: number;
    audit_update: boolean;
  }>(sql`
    select r.rolsuper as superuser, r.rolcreaterole as create_role, r.rolcreatedb as create_db,
      r.rolbypassrls as bypass_rls,
      has_schema_privilege(current_user, 'public', 'CREATE') as schema_create,
      (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relowner = r.oid) as owned,
      coalesce((select has_table_privilege(current_user, 'public.audit_logs', 'UPDATE')
        or has_table_privilege(current_user, 'public.audit_logs', 'DELETE')
        where to_regclass('public.audit_logs') is not null), false) as audit_update
    from pg_roles r where r.rolname = current_user`);
  const row = result.rows[0];
  if (!row) return ["unknown_role"];
  const issues: string[] = [];
  if (row.superuser) issues.push("superuser");
  if (row.create_role) issues.push("may_create_roles");
  if (row.create_db) issues.push("may_create_databases");
  if (row.bypass_rls) issues.push("bypasses_row_security");
  if (row.schema_create) issues.push("may_create_in_schema");
  if (row.owned > 0) issues.push("owns_tables");
  if (row.audit_update) issues.push("may_change_audit_log");
  return issues;
}

/** Hours since the newest encrypted backup in BACKUP_LOCAL_DIR (daily or monthly), or null when there is none. */
export function newestBackupAgeHours(
  dir: string,
  now: Date = new Date(),
): number | null {
  let newest = 0;
  for (const kind of ["daily", "monthly"]) {
    let names: string[];
    try {
      names = readdirSync(join(dir, kind));
    } catch {
      continue;
    }
    for (const name of names)
      if (name.endsWith(".dump.age"))
        newest = Math.max(newest, statSync(join(dir, kind, name)).mtimeMs);
  }
  return newest === 0 ? null : (now.getTime() - newest) / 3_600_000;
}

/** `scripts/backup-files.sh` touches this file in BACKUP_LOCAL_DIR after a complete, checked run (Phase 78). */
export const FILES_BACKUP_MARKER = "files-backup.ok";

/** Hours since the last complete backup of the uploaded files, or null when there was none. */
export function filesBackupAgeHours(
  dir: string,
  now: Date = new Date(),
): number | null {
  try {
    const at = statSync(join(dir, FILES_BACKUP_MARKER)).mtimeMs;
    return (now.getTime() - at) / 3_600_000;
  } catch {
    return null;
  }
}

/**
 * Point-in-time recovery (Phase 78, ADR-0090) needs every write-ahead-log file copied off the server. PostgreSQL's
 * own statistics say whether that works; any role may read them.
 */
export async function walArchiveAlert(
  db: Database,
): Promise<DataSafetyAlert | null> {
  const result = await db.execute<{
    on: boolean;
    failing: boolean;
    failed: string;
  }>(sql`
    select current_setting('archive_mode') in ('on', 'always') as on,
      coalesce(last_failed_time > coalesce(last_archived_time, '-infinity'), false) as failing,
      failed_count::text as failed
    from pg_stat_archiver`);
  const row = result.rows[0]!;
  if (!row.on)
    return {
      code: "wal_archive_off",
      message:
        "point-in-time recovery is off (archive_mode): up to a day of work can be lost. See backup-and-restore.md",
    };
  if (row.failing)
    return {
      code: "wal_archive_failing",
      message: `the database log is not being archived (${row.failed} failure(s)): point-in-time recovery has stopped`,
    };
  return null;
}

/** The nightly backup runs at 02:30; more than 26 hours without a new file means at least one night was missed. */
export const BACKUP_MAX_AGE_HOURS = 26;

export async function dataSafetyAlerts(
  db: Database,
  options: {
    serverEnv: boolean;
    backupDir?: string;
    /** Uploaded files are in a bucket (STORAGE_DRIVER=s3), so they need a backup of their own. */
    filesStored?: boolean;
    /** Check that the write-ahead log is archived (off when the database host does it: PITR_MANAGED=true). */
    walArchive?: boolean;
    now?: Date;
  },
): Promise<DataSafetyAlert[]> {
  const alerts: DataSafetyAlert[] = [];
  if (options.serverEnv) {
    const issues = await databaseRoleIssues(db);
    if (issues.length)
      alerts.push({
        code: "db_role_too_powerful",
        message: `the app's database role should be app_rw (npm run db:roles): ${issues.join(", ")}`,
      });
  }
  if (options.walArchive) {
    const alert = await walArchiveAlert(db);
    if (alert) alerts.push(alert);
  }
  if (options.backupDir && options.filesStored) {
    const age = filesBackupAgeHours(options.backupDir, options.now);
    if (age === null)
      alerts.push({
        code: "files_backup_missing",
        message:
          "uploaded files have never been backed up (scripts/backup-files.sh)",
      });
    else if (age > BACKUP_MAX_AGE_HOURS)
      alerts.push({
        code: "files_backup_stale",
        message: `the uploaded files were last backed up ${Math.floor(age)} hours ago (more than ${BACKUP_MAX_AGE_HOURS})`,
      });
  }
  if (options.backupDir) {
    const age = newestBackupAgeHours(options.backupDir, options.now);
    if (age === null)
      alerts.push({
        code: "backup_missing",
        message: "no encrypted backup found in BACKUP_LOCAL_DIR",
      });
    else if (age > BACKUP_MAX_AGE_HOURS)
      alerts.push({
        code: "backup_stale",
        message: `newest backup is ${Math.floor(age)} hours old (more than ${BACKUP_MAX_AGE_HOURS})`,
      });
  }
  return alerts;
}
