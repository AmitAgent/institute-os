import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { roleNames, setUpRoles } from "../../scripts/db-roles";
import {
  createInstituteDatabase,
  setInstituteDatabaseStatus,
} from "../../scripts/lib/institute-database";
import { createDb, withAllTenants, type DbHandle } from "@/lib/db";
import {
  closeInstitutePools,
  findInstituteDatabase,
  forEachInstitute,
  instituteAppUrl,
  NoInstituteDatabaseError,
  routingHandle,
  setInstituteDatabaseResolver,
  urlForDatabase,
  withInstituteDatabase,
  type InstituteConfig,
} from "@/lib/db/institutes";
import { templateClause } from "./template-db";

vi.mock("server-only", () => ({}));

/**
 * Phase 55 (ADR-0086): one database per institute. A request for institute A can never open institute B's database;
 * a missing or suspended institute gets no connection; migrations run over every institute database.
 */
const adminUrl = process.env.DATABASE_URL!;
const tag = `${process.pid}${Date.now() % 100000}`;
const controlName = `institute_os_p55c_${process.pid}_${Date.now()}`;
const names = roleNames(`c${tag}_`);
const pw = {
  app: randomBytes(18).toString("base64url"),
  migrator: randomBytes(18).toString("base64url"),
  backup: randomBytes(18).toString("base64url"),
};
const passwordKey = randomBytes(32).toString("base64url");
const slugA = `p55a-${tag}`;
const slugB = `p55b-${tag}`;
const created: { databaseName: string; role: string }[] = [];
let control: DbHandle;
let config: InstituteConfig;
let routing: DbHandle;

const controlAdminUrl = () => urlForDatabase(adminUrl, controlName);
const controlLogin = (user: string, password: string) =>
  urlForDatabase(adminUrl, controlName, { user, password });

async function asAdmin<T>(url: string, fn: (c: Client) => Promise<T>) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  await asAdmin(adminUrl, (c) =>
    c.query(`CREATE DATABASE "${controlName}"${templateClause()}`),
  );
  if (!templateClause())
    execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
      env: {
        ...process.env,
        DATABASE_URL: controlAdminUrl(),
        APP_ENV: "test",
        NODE_ENV: "test",
      },
      stdio: "ignore",
    });
  await setUpRoles(controlAdminUrl(), names, pw);
  control = createDb(controlLogin(names.app, pw.app), { max: 2 });
  const template = process.env.INTEGRATION_TEMPLATE_DB;
  for (const [slug, domain] of [
    [slugA, `${slugA}.example.in`],
    [slugB, `${slugB}.example.in`],
  ] as const)
    created.push(
      await createInstituteDatabase({
        adminUrl: controlAdminUrl(),
        migrationUrl: controlLogin(names.migrator, pw.migrator),
        control: control.db,
        passwordKey,
        roles: { migrator: names.migrator, backup: names.backup },
        slug,
        domain,
        ...(template ? { template } : {}),
      }),
    );
  // Each institute database holds its own institute.
  for (const [i, slug] of [slugA, slugB].entries())
    await asAdmin(
      urlForDatabase(adminUrl, created[i]!.databaseName),
      async (c) => {
        const t = await c.query(
          "insert into tenants (slug, name) values ($1, $2) returning id",
          [slug, `Institute ${slug}`],
        );
        await c.query(
          "insert into tenant_settings (tenant_id, city) values ($1, $2)",
          [t.rows[0].id, `City ${slug}`],
        );
      },
    );
  config = {
    controlUrl: controlLogin(names.app, pw.app),
    passwordKey,
    poolLimit: 1,
  };
  routing = routingHandle(config);
}, 300_000);

afterAll(async () => {
  setInstituteDatabaseResolver(undefined);
  await closeInstitutePools();
  await control?.pool.end();
  await asAdmin(adminUrl, async (c) => {
    for (const d of created)
      await c.query(`DROP DATABASE IF EXISTS "${d.databaseName}" WITH (FORCE)`);
    await c.query(`DROP DATABASE IF EXISTS "${controlName}" WITH (FORCE)`);
    for (const role of [...created.map((d) => d.role), ...Object.values(names)])
      await c.query(`DROP ROLE IF EXISTS "${role}"`);
  });
});

const instituteNames = () =>
  withAllTenants(
    async () =>
      (
        await routing.db.execute<{ name: string; city: string }>(
          sql`select t.name, s.city from tenants t join tenant_settings s on s.tenant_id = t.id`,
        )
      ).rows,
  );

describe("Phase 55: one database per institute", () => {
  it("each institute's queries reach only its own database", async () => {
    const [a, b] = created;
    expect(
      await withInstituteDatabase(a!.databaseName, instituteNames),
    ).toEqual([{ name: `Institute ${slugA}`, city: `City ${slugA}` }]);
    expect(
      await withInstituteDatabase(b!.databaseName, instituteNames),
    ).toEqual([{ name: `Institute ${slugB}`, city: `City ${slugB}` }]);
    // A transaction stays in its institute's database too.
    const inTx = await withInstituteDatabase(a!.databaseName, () =>
      routing.db.transaction(
        async (tx) =>
          (
            await tx.execute<{ db: string }>(
              sql`select current_database() as db`,
            )
          ).rows[0]!.db,
      ),
    );
    expect(inTx).toBe(a!.databaseName);
  });

  it("in a database made from empty, the app's role can add to the audit log but not change it", async () => {
    const made = await createInstituteDatabase({
      adminUrl: controlAdminUrl(),
      migrationUrl: controlLogin(names.migrator, pw.migrator),
      control: control.db,
      passwordKey,
      roles: { migrator: names.migrator, backup: names.backup },
      slug: `${slugA}-empty`,
      domain: null,
    });
    created.push(made);
    await asAdmin(urlForDatabase(adminUrl, made.databaseName), async (c) => {
      const { rows } = await c.query(
        `select has_table_privilege($1, 'audit_logs', 'INSERT') as add,
             has_table_privilege($1, 'audit_logs', 'UPDATE') as change,
             has_table_privilege($1, 'audit_logs', 'DELETE') as remove`,
        [made.role],
      );
      expect(rows[0]).toEqual({ add: true, change: false, remove: false });
    });
    // The tests below expect only the first two institutes.
    await setInstituteDatabaseStatus(control.db, `${slugA}-empty`, "erased");
  });

  it("the request's host picks the database; an unknown or suspended institute gets no connection", async () => {
    let host = `${slugB}.example.in`;
    setInstituteDatabaseResolver(async () => {
      const row = await findInstituteDatabase(control.db, {
        by: "domain",
        domain: host,
      });
      return row?.databaseName ?? null;
    });
    expect((await instituteNames())[0]!.name).toBe(`Institute ${slugB}`);
    host = "nobody.example.in";
    await expect(instituteNames()).rejects.toMatchObject({
      cause: expect.any(NoInstituteDatabaseError),
    });
    await setInstituteDatabaseStatus(control.db, slugB, "suspended");
    host = `${slugB}.example.in`;
    await expect(instituteNames()).rejects.toMatchObject({
      cause: expect.any(NoInstituteDatabaseError),
    });
    await setInstituteDatabaseStatus(control.db, slugB, "active");
    setInstituteDatabaseResolver(undefined);
    await expect(instituteNames()).rejects.toMatchObject({
      cause: expect.any(NoInstituteDatabaseError),
    });
  });

  it("an institute's role can connect to its own database only", async () => {
    const [a, b] = created;
    await asAdmin(instituteAppUrl(config, a!.databaseName), async (c) => {
      expect(
        (await c.query("select current_database() as db")).rows[0].db,
      ).toBe(a!.databaseName);
      await expect(c.query("create table x (id int)")).rejects.toThrow(
        /permission denied/,
      );
    });
    const aLogin = new URL(instituteAppUrl(config, a!.databaseName));
    for (const other of [b!.databaseName, controlName]) {
      const url = urlForDatabase(aLogin.toString(), other);
      await expect(asAdmin(url, async () => undefined)).rejects.toThrow(
        /permission denied for database/,
      );
    }
  });

  it("cron loops visit every active institute; migrations run over every institute database", async () => {
    await setInstituteDatabaseStatus(control.db, slugA, "suspended");
    const visited = await forEachInstitute(control.db, async (i) =>
      withAllTenants(
        async () =>
          (
            await routing.db.execute<{ db: string }>(
              sql`select current_database() as db`,
            )
          ).rows[0]!.db === i!.databaseName,
      ),
    );
    expect(visited).toEqual([{ slug: slugB, ok: true, value: true }]);
    await setInstituteDatabaseStatus(control.db, slugA, "active");

    const out = execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
      env: {
        ...process.env,
        APP_ENV: "test",
        NODE_ENV: "test",
        DATABASE_MODE: "per_institute",
        DATABASE_URL: controlLogin(names.app, pw.app),
        MIGRATION_DATABASE_URL: controlLogin(names.migrator, pw.migrator),
        INSTITUTE_DB_PASSWORD_KEY: passwordKey,
      },
      encoding: "utf8",
    });
    expect(out).toContain("control database: up to date");
    expect(out).toContain(`${slugA} (${created[0]!.databaseName}): up to date`);
    expect(out).toContain(`${slugB} (${created[1]!.databaseName}): up to date`);
    expect(out).toContain("2 institute database(s)");
  }, 120_000);
});
