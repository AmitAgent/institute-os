import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { createDb } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import {
  listPresets,
  loadPresets,
  readPresetFiles,
} from "../src/modules/tenancy/presets";
import { loadLocalEnv } from "./lib/load-env";

/**
 * Loads institute presets into the database (Phase 66, ADR-0071).
 *
 *   npm run institute:presets            # load config/institute-presets/*.json
 *   npm run institute:presets -- --list  # show what is stored
 *
 * A bad file stops the load before anything is written. A changed preset goes up one version.
 */
async function main() {
  loadLocalEnv();
  const { values } = parseArgs({
    options: { list: { type: "boolean" }, dir: { type: "string" } },
  });
  const env = parseEnv();
  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    if (!values.list) {
      const presets = readPresetFiles(
        resolve(values.dir ?? "config/institute-presets"),
      );
      for (const r of await loadPresets(db, presets))
        console.log(`${r.key}: ${r.change} (version ${r.version})`);
    }
    for (const p of await listPresets(db))
      console.log(
        `  ${p.key.padEnd(24)} v${p.version}  ${p.board} · ${p.name}`,
      );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
