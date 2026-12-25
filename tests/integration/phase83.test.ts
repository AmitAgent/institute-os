import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { verifyPassword } from "better-auth/crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const live = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("@/lib/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/env")>()),
  getEnv: () => live.env,
}));

import { createDb, type DbHandle } from "@/lib/db";
import { closeInstitutePools, urlForDatabase } from "@/lib/db/institutes";
import { parseEnv, type ServerEnv } from "@/lib/env";
import { getInstituteDetails } from "@/modules/super-admin/details";
import { addHelper, listLinks } from "@/modules/super-admin/helpers";
import { providerToday, SuperInputError } from "@/modules/super-admin/input";
import {
  getInstituteRecharges,
  listInstitutes,
  recordInstituteRecharge,
} from "@/modules/super-admin/institutes";
import {
  changeInstituteJob,
  listInstituteJobs,
  requestInstitute,
  type NewInstituteInput,
} from "@/modules/super-admin/new-institute";
import { addCost, getReport, removeCost } from "@/modules/super-admin/reports";
import {
  answerWebsiteRequest,
  listWebsiteRequests,
} from "@/modules/super-admin/support";
import { loadPresets, readPresetFiles } from "@/modules/tenancy/presets";
import { roleNames, setUpRoles } from "../../scripts/db-roles";
import { runInstituteJobs } from "../../scripts/institute-jobs";
import { freshDatabase } from "./fresh-db";

/**
 * Phase 83 (ADR-0096): the form only writes a request, as the app's own weak role; the server job makes the institute in
 * its own database and can be stopped and run again. Then requests from institutes, and the income and cost report.
 */
const adminUrl = process.env.DATABASE_URL!;
const tag = `${process.pid}${Date.now() % 100000}`;
const names = roleNames(`j${tag}_`);
const pw = {
  app: randomBytes(18).toString("base64url"),
  migrator: randomBytes(18).toString("base64url"),
  backup: randomBytes(18).toString("base64url"),
};
const school = `p83a-${tag}`;
const demo = `p83b-${tag}`;
const nameOf = (slug: string) => `io_${slug.replaceAll("-", "_")}`;
const template = process.env.INTEGRATION_TEMPLATE_DB;
const PASSWORD = "first password 1";
const today = providerToday();
const actor = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "me@provider.example",
  ip: null,
};
let w: Awaited<ReturnType<typeof freshDatabase>>;
let env: ServerEnv;
let app: DbHandle;
let presetKey: string;
let helper: number;

const input = (over: Partial<NewInstituteInput> = {}): NewInstituteInput => ({
  name: "Sunrise School",
  slug: school,
  presetKey,
  domain: `${school}.example.in`,
  branchName: "Main branch",
  ownerName: "Owner",
  ownerEmail: "Owner@School.example",
  ownerPassword: PASSWORD,
  freeMonths: "1",
  helper: String(helper),
  kind: "customer",
  contactName: "Mr Contact",
  contactPhone: "9876543210",
  address: "",
  joinedOn: today,
  setupFee: "3000",
  notes: "",
  ...over,
});
const ask = (over: Partial<NewInstituteInput> = {}) =>
  requestInstitute(actor, input(over), 2026);
const run = () =>
  runInstituteJobs(env, {
    roles: { backup: names.backup },
    ...(template ? { template } : {}),
  });
/** Reads an institute's own database as the superuser. */
async function inside<T extends object>(
  slug: string,
  text: string,
  values: unknown[] = [],
) {
  const c = new Client({
    connectionString: urlForDatabase(adminUrl, nameOf(slug)),
  });
  await c.connect();
  try {
    return (await c.query(text, values)).rows as T[];
  } finally {
    await c.end();
  }
}

beforeAll(async () => {
  w = await freshDatabase("p83");
  await setUpRoles(w.url, names, pw);
  const as = (user: string, password: string) => {
    const url = new URL(w.url);
    url.username = user;
    url.password = password;
    return url.toString();
  };
  env = parseEnv({
    APP_ENV: "test",
    DATABASE_MODE: "per_institute",
    DATABASE_URL: as(names.app, pw.app),
    MIGRATION_DATABASE_URL: as(names.migrator, pw.migrator),
    INSTITUTE_DB_PASSWORD_KEY: randomBytes(32).toString("base64url"),
    AUTH_SECRET: "x".repeat(40),
    SUPER_ADMIN_HOST: "super.example.in",
  });
  live.env = env;
  app = createDb(env.DATABASE_URL, { max: 1 });
  const presets = readPresetFiles(resolve("config/institute-presets"));
  await loadPresets(w.handle.db, presets);
  presetKey = presets[0]!.key;
  helper = await addHelper(actor, {
    name: "Helper",
    phone: "9876543211",
    language: "Hindi",
    joiningPercent: "30",
    monthly: "400",
  });
}, 200_000);

afterAll(async () => {
  delete process.env.DB_ADMIN_URL;
  await app?.pool.end();
  await closeInstitutePools();
  await w?.drop();
  const c = new Client({ connectionString: adminUrl });
  await c.connect();
  for (const slug of [school, demo])
    await c.query(`DROP DATABASE IF EXISTS "${nameOf(slug)}" WITH (FORCE)`);
  for (const role of [
    `${nameOf(school)}_app`,
    `${nameOf(demo)}_app`,
    ...Object.values(names),
  ])
    await c.query(`DROP ROLE IF EXISTS "${role}"`);
  await c.end();
});

describe("adding an institute from a form (83)", () => {
  it("checks every field before anything is stored", async () => {
    for (const [bad, field] of [
      [{ name: "" }, "name"],
      [{ slug: "Sunrise School" }, "slug"],
      [{ slug: "new" }, "slug"],
      [{ presetKey: "none" }, "presetKey"],
      [{ domain: "school" }, "domain"],
      [{ domain: "super.example.in" }, "domain"],
      [{ ownerEmail: "owner" }, "ownerEmail"],
      [{ ownerPassword: "short" }, "ownerPassword"],
      [{ freeMonths: "2" }, "freeMonths"],
      [{ kind: "demo", freeMonths: "13", setupFee: "" }, "freeMonths"],
      [{ kind: "demo" }, "setupFee"],
      [{ setupFee: "1000" }, "setupFee"],
    ] as [Partial<NewInstituteInput>, string][])
      await expect(ask(bad), field).rejects.toMatchObject({
        name: "SuperInputError",
        fieldErrors: { [field]: expect.any(String) },
      });
    expect(await listInstituteJobs()).toEqual([]);
  });

  it("stores one request for a double click, with the password only as a hash", async () => {
    const both = await Promise.allSettled([ask(), ask()]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await listInstituteJobs()).toMatchObject([
      { slug: school, status: "waiting" },
    ]);
    const everything = JSON.stringify([
      await w.sql("select * from provider_institute_jobs"),
      await w.sql("select * from provider_audit_logs"),
    ]);
    expect(everything).not.toContain(PASSWORD);
    // The website itself could not have made a database.
    await expect(
      app.pool.query(`CREATE DATABASE "${nameOf(school)}"`),
    ).rejects.toThrow(/permission denied/);
  });

  it("a failure is shown in plain words and can be tried again until it works", async () => {
    // No DB_ADMIN_URL: fails before anything is made.
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await run()).toEqual({ done: [], failed: [school] });
    const [failed] = await listInstituteJobs();
    expect(failed).toMatchObject({ status: "failed" });
    expect(failed!.problem).toMatch(/could not be finished/);
    // Nothing happens to it by itself.
    expect(await run()).toEqual({ done: [], failed: [] });

    process.env.DB_ADMIN_URL = w.url;
    await changeInstituteJob(actor, school, "retry");
    await expect(
      changeInstituteJob(actor, school, "remove"),
    ).rejects.toBeInstanceOf(SuperInputError);
    // Stopped after the institute was made, before its first month: the last step fails once.
    await w.sql(
      "alter table provider_institutes add constraint stop_once check (false) not valid",
    );
    expect((await run()).failed).toEqual([school]);
    await w.sql("alter table provider_institutes drop constraint stop_once");
    await changeInstituteJob(actor, school, "retry");
    // Two runs at the same moment: one does the work.
    const results = await Promise.all([run(), run()]);
    expect(results.flatMap((r) => r.done)).toEqual([school]);
    log.mockRestore();
  }, 200_000);

  it("the institute is complete: own database, owner, one free month, details and helper", async () => {
    expect(await listInstituteJobs()).toEqual([]);
    expect(await listInstitutes()).toMatchObject([
      { slug: school, name: "Sunrise School", domain: `${school}.example.in` },
    ]);
    const { view } = await getInstituteRecharges(school);
    expect(view.recharges).toMatchObject([
      {
        kind: "free",
        months: 1,
        note: "First month, included in the one-time fee",
      },
    ]);
    expect(await getInstituteDetails(school)).toMatchObject({
      kind: "customer",
      setupFeePaise: 300_000,
      setupPaidOn: null,
      contactPhone: "919876543210",
    });
    expect(await listLinks(school)).toMatchObject([
      { helper: { number: helper } },
    ]);
    const [owner] = await inside<{ email: string; password: string }>(
      school,
      "select u.email, a.password from users u join accounts a on a.user_id = u.id",
    );
    expect(owner!.email).toBe("owner@school.example");
    expect(
      await verifyPassword({ hash: owner!.password, password: PASSWORD }),
    ).toBe(true);
    const [classes] = await inside<{ n: number }>(
      school,
      "select count(*)::int as n from school_classes",
    );
    expect(classes!.n).toBeGreaterThan(0);
    const [job] = await w.sql(
      "select status, owner_password_hash from provider_institute_jobs",
    );
    expect(job).toEqual({ status: "done", owner_password_hash: null });
  });

  it("a used short name or domain is refused; a demo institute gets its free months", async () => {
    await expect(ask()).rejects.toMatchObject({
      fieldErrors: { slug: expect.any(String), domain: expect.any(String) },
    });
    await ask({
      slug: demo,
      domain: "",
      kind: "demo",
      setupFee: "",
      freeMonths: "6",
      helper: "",
    });
    expect(await run()).toEqual({ done: [demo], failed: [] });
    const { view } = await getInstituteRecharges(demo);
    expect(view.recharges).toMatchObject([{ kind: "free", months: 6 }]);
    expect(await listLinks(demo)).toEqual([]);
  }, 100_000);
});

describe("requests from institutes (83)", () => {
  it("shows only the website topic, and an answer reaches that institute only", async () => {
    const raise = async (slug: string, topic: string) => {
      const [row] = await inside<{ id: string }>(
        slug,
        `insert into support_requests (tenant_id, topic, subject, body, raised_by_user_id)
         select t.id, $1, 'Subject ' || $1, 'Please change the colours', u.id from tenants t, users u limit 1 returning id`,
        [topic],
      );
      return row!.id;
    };
    const website = await raise(school, "website");
    const other = await raise(school, "problem");
    expect(await listWebsiteRequests()).toMatchObject([
      { id: website, institute: school, status: "open" },
    ]);
    const answer = (slug: string, id: string, response = "Done") =>
      answerWebsiteRequest(actor, slug, { id, response });
    await expect(answer(school, other)).rejects.toBeInstanceOf(SuperInputError);
    await expect(answer(demo, website)).rejects.toBeInstanceOf(SuperInputError);
    await expect(answer(school, "x")).rejects.toBeInstanceOf(SuperInputError);
    await expect(answer(school, website, " ")).rejects.toMatchObject({
      fieldErrors: { response: expect.any(String) },
    });
    await answer(school, website);
    expect(await listWebsiteRequests()).toMatchObject([
      { id: website, status: "answered" },
    ]);
    const log = await inside(
      school,
      "select source from audit_logs where action = 'support_request.answered'",
    );
    expect(log).toEqual([{ source: "app" }]);
  });
});

describe("income and cost (83)", () => {
  it("adds up recharges, one-time fees, helpers and typed costs by month", async () => {
    const { view } = await getInstituteRecharges(school);
    await recordInstituteRecharge(actor, school, {
      kind: "paid",
      months: 3,
      paidOn: today,
      reference: "UTR1",
      note: "",
      expectedValidUntil: view.status.validUntil,
    });
    await w.sql(
      "update provider_institutes set setup_paid_on = $1, setup_reference = 'UTR2' where slug = $2",
      [today, school],
    );
    const cost = { paidOn: today, label: "Server", amount: "1,500", slug: "" };
    await addCost(actor, cost);
    await addCost(actor, {
      ...cost,
      slug: demo,
      label: "Domain",
      amount: "700",
    });
    for (const bad of [{ amount: "0" }, { label: "" }, { paidOn: "" }])
      await expect(addCost(actor, { ...cost, ...bad })).rejects.toBeInstanceOf(
        SuperInputError,
      );
    const month = today.slice(0, 7);
    const report = await getReport(month);
    expect(report.unreachable).toEqual([]);
    expect(report.rows.map((r) => [r.slug, r.result])).toEqual([
      [school, 900_000],
      [demo, -70_000],
      [null, -150_000],
    ]);
    expect(report.year[0]).toMatchObject({ month, result: 680_000 });
    await removeCost(actor, report.costs[0]!.id);
    await expect(removeCost(actor, report.costs[0]!.id)).rejects.toBeInstanceOf(
      SuperInputError,
    );
    expect((await getReport(month)).costs).toHaveLength(1);
  });

  it("says when an institute's database does not answer", async () => {
    await w.sql(
      "update institute_databases set database_name = 'io_missing' where slug = $1",
      [demo],
    );
    expect((await getReport(today.slice(0, 7))).unreachable).toEqual([demo]);
    await w.sql(
      "update institute_databases set database_name = $2 where slug = $1",
      [demo, nameOf(demo)],
    );
  });
});
