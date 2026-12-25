import { parseArgs } from "node:util";
import { parseEnv } from "../src/lib/env";
import {
  answerSupportRequest,
  providerSupportQueue,
  SupportNotFoundError,
} from "../src/modules/growth/support";
import { forEachInstituteDb } from "./lib/institute-db";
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
  let answered = false;
  let open = 0;
  await forEachInstituteDb(env, async ({ db }) => {
    if (values.answer) {
      if (!values.text) throw new Error('Add --text "your answer".');
      // One database per institute: the request is in one of them.
      try {
        await answerSupportRequest(db, {
          id: values.answer,
          response: values.text,
        });
        answered = true;
      } catch (error) {
        if (!(error instanceof SupportNotFoundError)) throw error;
      }
      return;
    }
    const queue = await providerSupportQueue(db);
    open += queue.length;
    for (const r of queue)
      console.log(
        `\n${r.id}  ${r.institute}  ${r.status}  ${r.createdAt.toISOString().slice(0, 16)}  [${r.topic}] ${r.subject}${r.screen ? `  (${r.screen})` : ""}\n  ${r.body.replace(/\n/g, "\n  ")}`,
      );
  });
  if (values.answer) {
    if (!answered) throw new SupportNotFoundError();
    console.log("Answered.");
  } else if (!open) console.log("No open requests.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
