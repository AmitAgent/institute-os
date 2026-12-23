import { execFileSync } from "node:child_process";
import { Client } from "pg";

/** Migrates one template database for the whole run; test databases are copied from it (template-db.ts). */
export async function setup() {
  const adminUrl = process.env.DATABASE_URL;
  if (!adminUrl) return;
  const name = `institute_os_tpl_${process.pid}_${Date.now()}`;
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: {
      ...process.env,
      DATABASE_URL: url.toString(),
      APP_ENV: "test",
      NODE_ENV: "test",
    } as NodeJS.ProcessEnv,
    stdio: "ignore",
  });
  process.env.INTEGRATION_TEMPLATE_DB = name;
  return async () => {
    const a = new Client({ connectionString: adminUrl });
    await a.connect();
    await a.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await a.end();
  };
}
