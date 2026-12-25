import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import { institutePassword, urlForDatabase } from "@/lib/db/institutes";
import { dataSafetyAlerts } from "@/modules/operations/data-safety";
import { roleNames, setUpRoles } from "../../scripts/db-roles";
import { restoreInstitute } from "../../scripts/institute-restore";
import { createInstituteDatabase } from "../../scripts/lib/institute-database";
import { templateClause } from "./template-db";

vi.mock("server-only", () => ({}));

/**
 * Phase 78 (ADR-0090): the restore drill with two institutes, provider scripts in per_institute mode, and the alerts
 * for file backups and the archived database log.
 */
const adminUrl = process.env.DATABASE_URL!;
const tag = `${process.pid}${Date.now() % 100000}`;
const controlName = `institute_os_p78c_${process.pid}_${Date.now()}`;
const names = roleNames(`r${tag}_`);
const pw = {
  app: randomBytes(18).toString("base64url"),
  migrator: randomBytes(18).toString("base64url"),
  backup: randomBytes(18).toString("base64url"),
};
const passwordKey = randomBytes(32).toString("base64url");
const slugs = [`p78a-${tag}`, `p78b-${tag}`] as const;
const databases: string[] = [];
const extra: string[] = [];
let control: DbHandle;

const controlAdminUrl = () => urlForDatabase(adminUrl, controlName);
const login = (user: string, password: string, database = controlName) =>
  urlForDatabase(adminUrl, database, { user, password });

async function on<T>(url: string, fn: (c: Client) => Promise<T>) {
  const c = new Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}
const names78 = (database: string) =>
  on(urlForDatabase(adminUrl, database), async (c) =>
    (
      await c.query<{ full_name: string }>(
        "select full_name from students order by full_name",
      )
    ).rows.map((r) => r.full_name),
  );
const addStudent = (database: string, name: string) =>
  on(urlForDatabase(adminUrl, database), (c) =>
    c.query(
      "insert into students (tenant_id, full_name) select id, $1 from tenants",
      [name],
    ),
  );

/** pg_dump must match the server's major version (as backup-db.sh checks). */
const toolMajor = Number(
  /(\d+)/.exec(
    spawnSync("pg_dump", ["--version"], { encoding: "utf8" }).stdout ?? "",
  )?.[1] ?? 0,
);
const serverMajor = await on(adminUrl, async (c) =>
  Math.floor(
    Number(
      (await c.query("show server_version_num")).rows[0].server_version_num,
    ) / 10000,
  ),
);

const script = (file: string, args: string[], env: Record<string, string>) =>
  spawnSync("npx", ["tsx", `scripts/${file}`, ...args], {
    env: {
      ...process.env,
      APP_ENV: "test",
      NODE_ENV: "test",
      DATABASE_MODE: "per_institute",
      DATABASE_URL: login(names.app, pw.app),
      INSTITUTE_DB_PASSWORD_KEY: passwordKey,
      AUTH_SECRET: "x".repeat(40),
      ...env,
    },
    encoding: "utf8",
  });

beforeAll(async () => {
  await on(adminUrl, (c) =>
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
  control = createDb(login(names.app, pw.app), { max: 1 });
  const template = process.env.INTEGRATION_TEMPLATE_DB;
  for (const slug of slugs) {
    const { databaseName } = await createInstituteDatabase({
      adminUrl: controlAdminUrl(),
      migrationUrl: login(names.migrator, pw.migrator),
      control: control.db,
      passwordKey,
      roles: { migrator: names.migrator, backup: names.backup },
      slug,
      domain: `${slug}.example.in`,
      ...(template ? { template } : {}),
    });
    databases.push(databaseName);
    await on(urlForDatabase(adminUrl, databaseName), async (c) => {
      const t = await c.query(
        "insert into tenants (slug, name) values ($1, $2) returning id",
        [slug, `Institute ${slug}`],
      );
      await c.query("insert into tenant_settings (tenant_id) values ($1)", [
        t.rows[0].id,
      ]);
    });
    await addStudent(databaseName, "Asha (sample)");
    await addStudent(databaseName, "Bharat (sample)");
  }
}, 300_000);

afterAll(async () => {
  await control?.pool.end();
  await on(adminUrl, async (c) => {
    for (const d of [...databases, ...extra, controlName])
      await c.query(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`);
    for (const role of [
      ...databases.map((d) => `${d}_app`),
      ...Object.values(names),
    ])
      await c.query(`DROP ROLE IF EXISTS "${role}"`);
  });
});

describe("Phase 78: restore drill with two institutes", () => {
  it.skipIf(toolMajor !== serverMajor)(
    "restores one institute from its backup and leaves the other exactly as it was",
    async () => {
      const [a, b] = databases as [string, string];
      const file = join(mkdtempSync(join(tmpdir(), "p78-")), "a.dump");
      // The same command as scripts/backup-db.sh, as backup_reader.
      execFileSync(
        "pg_dump",
        [
          "--enable-row-security",
          "--format=custom",
          "--no-owner",
          "--no-privileges",
          "--file",
          file,
          login(names.backup, pw.backup, a),
        ],
        { env: { ...process.env, PGOPTIONS: "-c app.all_tenants=on" } },
      );
      // After the backup: damage at A, normal work at B.
      await on(urlForDatabase(adminUrl, a), (c) =>
        c.query("update students set full_name = 'DAMAGED'"),
      );
      await addStudent(b, "Chitra (after the backup)");

      const input = {
        adminUrl: controlAdminUrl(),
        slug: slugs[0],
        file,
        databaseName: a,
        roles: { migrator: names.migrator, backup: names.backup },
      };
      // Beside the live one first: nothing changes.
      const look = await restoreInstitute({
        ...input,
        swap: false,
        now: new Date("2027-01-05T02:30:00Z"),
      });
      extra.push(look.restoredAs);
      expect(look.counts).toMatch(/^2 students/);
      expect(await names78(a)).toEqual(["DAMAGED", "DAMAGED"]);
      expect(await names78(look.restoredAs)).toEqual([
        "Asha (sample)",
        "Bharat (sample)",
      ]);

      const done = await restoreInstitute({
        ...input,
        swap: true,
        now: new Date("2027-01-05T02:31:00Z"),
      });
      extra.push(done.previous!);
      expect(await names78(a)).toEqual(["Asha (sample)", "Bharat (sample)"]);
      // The way back is kept, and B still has its later work.
      expect(await names78(done.previous!)).toEqual(["DAMAGED", "DAMAGED"]);
      expect(await names78(b)).toEqual([
        "Asha (sample)",
        "Bharat (sample)",
        "Chitra (after the backup)",
      ]);
      // The institute's own role works in the restored database, and still cannot change the schema.
      await on(
        login(`${a}_app`, institutePassword(passwordKey, `${a}_app`), a),
        async (c) => {
          await c.query("select set_config('app.all_tenants', 'on', false)");
          expect(
            (await c.query("select count(*)::int as n from students")).rows[0]
              .n,
          ).toBe(2);
          await expect(c.query("create table x (id int)")).rejects.toThrow(
            /permission denied/,
          );
        },
      );

      // Another institute's backup is refused and leaves nothing behind.
      await expect(
        restoreInstitute({
          ...input,
          slug: slugs[1],
          databaseName: b,
          swap: true,
          now: new Date("2027-01-05T02:32:00Z"),
        }),
      ).rejects.toThrow(/does not hold only/);
      expect(await names78(b)).toHaveLength(3);
      const left = await on(adminUrl, (c) =>
        c.query("select 1 from pg_database where datname like $1", [
          `${b}_new_%`,
        ]),
      );
      expect(left.rowCount).toBe(0);
    },
    120_000,
  );
});

describe("Phase 78: provider scripts work in per_institute mode", () => {
  it("maintenance and ops:check open the institutes' own databases; create refuses a shared one on a server", () => {
    const list = script("maintenance.ts", ["--tenant", slugs[1], "--list"], {});
    expect(list.stderr).toBe("");
    expect(list.stdout).toContain(`Institute ${slugs[1]}`);

    const ops = script("ops-check.ts", [], {});
    expect(ops.status).toBe(1);
    for (const slug of slugs) {
      expect(ops.stdout).toContain(`== ${slug}`);
      expect(ops.stdout).toContain(`ALERT cron_silent: [${slug}]`);
    }

    const create = script(
      "institute-create.ts",
      [
        "--slug",
        "x-school",
        "--name",
        "X",
        "--preset",
        "p",
        "--owner-email",
        "o@example.in",
        "--owner-name",
        "O",
      ],
      {
        APP_ENV: "staging",
        DATABASE_MODE: "single",
        AUTH_BASE_URL: "https://x.example.in",
        STORAGE_DRIVER: "s3",
        S3_ENDPOINT: "https://s3.example.in",
        S3_BUCKET: "bucket",
        S3_ACCESS_KEY_ID: "k",
        S3_SECRET_ACCESS_KEY: "s",
        DEFAULT_TENANT_SLUG: undefined as unknown as string,
      },
    );
    expect(create.status).toBe(1);
    expect(create.stderr).toContain("DATABASE_MODE=per_institute");
  }, 60_000);
});

describe("Phase 78: alerts", () => {
  it("warns when files are not backed up or the database log is not archived", async () => {
    const dir = mkdtempSync(join(tmpdir(), "p78-files-"));
    mkdirSync(join(dir, "daily"));
    writeFileSync(join(dir, "daily", "x.dump.age"), "x");
    const now = new Date();
    const codes = async (extraOptions: object) =>
      (
        await dataSafetyAlerts(control.db, {
          serverEnv: true,
          backupDir: dir,
          ...extraOptions,
        })
      ).map((a) => a.code);
    expect(await codes({})).toEqual([]);
    expect(await codes({ filesStored: true })).toEqual([
      "files_backup_missing",
    ]);
    const marker = join(dir, "files-backup.ok");
    writeFileSync(marker, now.toISOString());
    expect(await codes({ filesStored: true })).toEqual([]);
    utimesSync(marker, now, new Date(now.getTime() - 30 * 3_600_000));
    expect(await codes({ filesStored: true })).toEqual(["files_backup_stale"]);
    // The test server does not archive its log.
    expect(await codes({ walArchive: true })).toEqual(["wal_archive_off"]);
  });
});
