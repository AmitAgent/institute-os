import { parseArgs } from "node:util";
import { eq } from "drizzle-orm";
import { schema } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import {
  loadDefaultRubrics,
  readRubricFiles,
} from "../src/modules/growth-profile/rubrics";
import { openInstituteDb } from "./lib/institute-db";
import { loadLocalEnv } from "./lib/load-env";

/**
 * Loads the default growth rubrics (`config/growth-rubrics`) into one institute (Phase 70, ADR-0075). Adds only what
 * is missing; never changes a rubric the institute has reworded.
 *
 *   npm run growth:rubrics -- --check            # only check the files
 *   npm run growth:rubrics -- --tenant <slug>
 */
async function main() {
  loadLocalEnv();
  const { values } = parseArgs({
    options: { tenant: { type: "string" }, check: { type: "boolean" } },
  });
  const files = readRubricFiles();
  console.log(`${files.length} rubric files are valid.`);
  if (values.check) return;
  if (!values.tenant) throw new Error("Give --tenant <slug> or --check.");
  const env = parseEnv();
  const { db, pool } = await openInstituteDb(env, values.tenant);
  try {
    const [tenant] = await db
      .select({ id: schema.tenants.id })
      .from(schema.tenants)
      .where(eq(schema.tenants.slug, values.tenant));
    if (!tenant) throw new Error(`No institute "${values.tenant}".`);
    const result = await loadDefaultRubrics(
      db,
      { tenantId: tenant.id, userId: null },
      files,
    );
    console.log(
      `Added ${result.rubrics} rubrics and ${result.dimensions} dimensions.`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
