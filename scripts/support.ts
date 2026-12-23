import { parseArgs } from "node:util";
import { createDb } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import {
  answerSupportRequest,
  providerSupportQueue,
} from "../src/modules/growth/support";
import { loadLocalEnv } from "./lib/load-env";

/**
 * The provider's support desk (Phase 66, ADR-0071).
 *
 *   npm run support                                   # open and answered requests of every institute
 *   npm run support -- --answer <id> --text "..."     # answer one (again, if needed); the institute sees it at once
 *
 * Requests may name students or families to describe a problem: read them on the server, never copy them elsewhere.
 */
async function main() {
  loadLocalEnv();
  const { values } = parseArgs({
    options: { answer: { type: "string" }, text: { type: "string" } },
  });
  const env = parseEnv();
  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    if (values.answer) {
      if (!values.text) throw new Error('Add --text "your answer".');
      await answerSupportRequest(db, {
        id: values.answer,
        response: values.text,
      });
      console.log("Answered.");
      return;
    }
    const queue = await providerSupportQueue(db);
    if (!queue.length) console.log("No open requests.");
    for (const r of queue)
      console.log(
        `\n${r.id}  ${r.institute}  ${r.status}  ${r.createdAt.toISOString().slice(0, 16)}  [${r.topic}] ${r.subject}${r.screen ? `  (${r.screen})` : ""}\n  ${r.body.replace(/\n/g, "\n  ")}`,
      );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
