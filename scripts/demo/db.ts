import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { ADMIN_URL, DEMO_DB, DEMO_ENV, DEMO_URL } from "./env";

/**
 * Makes an empty demo database next to the ordinary one (which is never touched). `public.now()` answers with the
 * demo clock: the search path puts public before pg_catalog, so every column default, trigger and query uses it.
 */
export async function recreateDemoDatabase() {
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${DEMO_DB} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${DEMO_DB}`);
  await admin.query(
    `ALTER DATABASE ${DEMO_DB} SET search_path = public, pg_catalog`,
  );
  await admin.query(`ALTER DATABASE ${DEMO_DB} SET synchronous_commit = off`);
  await admin.end();
  const c = new Client({ connectionString: DEMO_URL });
  await c.connect();
  await c.query(`
    CREATE SCHEMA demo_clock;
    CREATE TABLE demo_clock.state (only_one boolean PRIMARY KEY DEFAULT true CHECK (only_one), shift interval NOT NULL);
    INSERT INTO demo_clock.state (shift) VALUES ('0');
    GRANT USAGE ON SCHEMA demo_clock TO PUBLIC;
    GRANT SELECT ON demo_clock.state TO PUBLIC;
    CREATE FUNCTION public.now() RETURNS timestamptz LANGUAGE sql STABLE PARALLEL SAFE AS
      $$ SELECT pg_catalog.now() + coalesce(nullif(pg_catalog.current_setting('demo.shift', true), '')::interval, (SELECT shift FROM demo_clock.state)) $$;`);
  await c.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: { ...process.env, ...DEMO_ENV },
    stdio: "inherit",
  });
}
