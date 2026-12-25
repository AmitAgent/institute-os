import { createDb, type Database } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import { dataSafetyAlerts } from "../src/modules/operations/data-safety";
import { checkSystemHealth } from "../src/modules/operations/health";
import { forEachInstituteDb } from "./lib/institute-db";
import { loadLocalEnv } from "./lib/load-env";

/**
 * Provider-only monitoring check (Phase 58, ADR-0063). Prints the heartbeats, the queue and every alert, and exits
 * 1 when there is any alert, so a cron line such as
 *
 *   *\/10 * * * *  cd /srv/institute-os && npm run --silent ops:check || <send the output to the provider and owner>
 *
 * raises the alarm. Counts only: nothing personal is printed.
 */
async function main() {
  loadLocalEnv();
  const env = parseEnv();
  const serverEnv = env.APP_ENV === "staging" || env.APP_ENV === "production";
  const found: string[] = [];
  const report = (
    label: string | null,
    alerts: { code: string; message: string }[],
  ) => {
    for (const a of alerts)
      found.push(`ALERT ${a.code}: ${label ? `[${label}] ` : ""}${a.message}`);
  };
  const health = async (db: Database, label: string | null) => {
    const result = await checkSystemHealth(db);
    if (label) console.log(`== ${label}`);
    for (const h of result.heartbeats)
      console.log(
        `${h.key.padEnd(14)} ${h.minutesAgo === null ? "never" : `${h.minutesAgo} min ago`}`,
      );
    const q = result.queue;
    console.log(
      `queue          overdue ${q.overdue}, failed (24 h) ${q.failedLast24h}, renders waiting ${q.renderQueued}, abandoned ${q.renderLeaseExpired}`,
    );
    report(label, result.alerts);
  };

  // DATABASE_URL: every institute in single mode, the control database in per_institute mode (Phase 78, ADR-0090).
  const perInstitute = env.DATABASE_MODE === "per_institute";
  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    if (!perInstitute) await health(db, null);
    // Phases 53, 54 and 78: app_rw on servers, recent backups of rows and files, and the log archived.
    report(
      perInstitute ? "control" : null,
      await dataSafetyAlerts(db, {
        serverEnv,
        backupDir: process.env.BACKUP_LOCAL_DIR || undefined,
        filesStored: env.STORAGE_DRIVER === "s3",
        walArchive: serverEnv && process.env.PITR_MANAGED !== "true",
      }),
    );
  } finally {
    await pool.end();
  }
  if (perInstitute)
    // Each institute's own jobs, queue and database role. One that cannot be reached does not hide the others.
    await forEachInstituteDb(env, async (handle, label) => {
      try {
        await health(handle.db, label);
        report(label, await dataSafetyAlerts(handle.db, { serverEnv }));
      } catch (error) {
        report(label, [
          {
            code: "database_unreachable",
            message: error instanceof Error ? error.name : "error",
          },
        ]);
      }
    });
  if (!found.length) console.log("OK: no alerts");
  for (const line of found) console.log(line);
  if (found.length) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(
    `ALERT ops_check_failed: ${error instanceof Error ? error.name : "error"}`,
  );
  process.exitCode = 1;
});
