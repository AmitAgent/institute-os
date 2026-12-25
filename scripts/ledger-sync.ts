import { closeInstitutePools } from "../src/lib/db/institutes";
import { syncLedger } from "../src/modules/super-admin/ledger-sync";
import { loadLocalEnv } from "./lib/load-env";

/**
 * Brings recharges into the partnership ledger (Phase 88, ADR-0097). Cron runs it; running it again changes nothing.
 * Fails only when an institute could not be read: what waits for cash is shown on the finance pages.
 */
async function main() {
  loadLocalEnv();
  try {
    const { posted, waiting, unreachable } = await syncLedger(null);
    if (posted || waiting.length)
      console.log(`Brought in: ${posted}. Waiting: ${waiting.length}.`);
    if (unreachable.length)
      throw new Error(`Could not read: ${unreachable.join(", ")}.`);
  } finally {
    await closeInstitutePools();
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  // The control database's pool would keep it open.
  .finally(() => process.exit());
