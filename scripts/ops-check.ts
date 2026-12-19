import { createDb } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import { checkSystemHealth } from "../src/modules/operations/health";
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
  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    const health = await checkSystemHealth(db);
    for (const h of health.heartbeats)
      console.log(
        `${h.key.padEnd(14)} ${h.minutesAgo === null ? "never" : `${h.minutesAgo} min ago`}`,
      );
    const q = health.queue;
    console.log(
      `queue          overdue ${q.overdue}, failed (24 h) ${q.failedLast24h}, renders waiting ${q.renderQueued}, abandoned ${q.renderLeaseExpired}`,
    );
    if (!health.alerts.length) {
      console.log("OK: no alerts");
      return;
    }
    for (const a of health.alerts) console.log(`ALERT ${a.code}: ${a.message}`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    `ALERT ops_check_failed: ${error instanceof Error ? error.name : "error"}`,
  );
  process.exitCode = 1;
});
