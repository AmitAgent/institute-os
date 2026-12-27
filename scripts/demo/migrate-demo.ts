import { Client } from "pg";
import { migrateDatabase } from "../lib/migrate-database";
import { assertDemoUrl } from "./only-demo";

/** Applies pending migrations to institute_os_demo and to nothing else. Adds what is missing; reseeds nothing. */
async function main() {
  const env = process.env;
  const url = assertDemoUrl(env.DATABASE_URL);
  if (env.MIGRATION_DATABASE_URL) assertDemoUrl(env.MIGRATION_DATABASE_URL);
  if (env.DATABASE_MODE !== "single")
    throw new Error(
      "Refused: the demo has one database (DATABASE_MODE=single).",
    );
  // Ask the server too: only a database made by scripts/demo has the demo clock.
  const client = new Client({ connectionString: url });
  await client.connect();
  const { rows } = await client.query<{ ok: boolean }>(
    "select current_database() = 'institute_os_demo' and to_regclass('demo_clock.state') is not null as ok",
  );
  await client.end();
  if (!rows[0]!.ok) throw new Error("Refused: this is not the demo database.");
  await migrateDatabase(url);
  console.log("institute_os_demo is up to date.");
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
