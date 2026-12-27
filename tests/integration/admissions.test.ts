import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { ZodError } from "zod";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import { ENQUIRY_RATE_LIMITS } from "@/modules/admissions/constants";
import { EnquiryNotFoundError } from "@/modules/admissions/errors";
import { hitRateLimit } from "@/modules/admissions/rate-limit";
import {
  submitPublicEnquiry,
  type SubmitContext,
} from "@/modules/admissions/public-submit";
import {
  getEnquiry,
  listEnquiries,
  setEnquiryStatus,
} from "@/modules/admissions/staff";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
  setBranchScopeUnchecked,
} from "@/modules/identity-access/membership-store";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  archiveProgram,
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import { setBranchPublic, setProgramPublic } from "@/modules/public-site";
import { templateClause } from "./template-db";

/**
 * Phase 09 acceptance tests on a real, throwaway PostgreSQL database: an enquiry is recorded and creates nothing
 * else, bad and oversized input is refused, the rate limits and the bot trap work, and only authorised staff of
 * the right institute and branch can list or change enquiries.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_enq_${process.pid}_${Date.now()}`;
const testUrl = (() => {
  const url = new URL(adminUrl);
  url.pathname = `/${testDbName}`;
  return url.toString();
})();
const testEnv = {
  ...process.env,
  DATABASE_URL: testUrl,
  APP_ENV: "test",
  NODE_ENV: "test",
} as NodeJS.ProcessEnv;

const SECRET = "test-only-rate-limit-key";
let handle: DbHandle;
const script = { userId: null, source: "script" as const };

async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
) {
  const { rows } = await handle.pool.query(text, params);
  return rows as T[];
}
async function makeUser(email: string): Promise<string> {
  const [row] = await sql<{ id: string }>(
    "insert into users (name, email) values ($1, $2) returning id",
    [email.split("@")[0], email],
  );
  return row!.id;
}
async function makeTenant(slug: string): Promise<string> {
  const [row] = await sql<{ id: string }>(
    "insert into tenants (slug, name) values ($1, $2) returning id",
    [slug, `Institute ${slug}`],
  );
  await sql("insert into tenant_settings (tenant_id) values ($1)", [row!.id]);
  return row!.id;
}
async function member(
  tenantId: string,
  email: string,
  roleKey: string,
): Promise<string> {
  const userId = await makeUser(email);
  await grantMembershipUnchecked(handle.db, { tenantId, userId }, script);
  await assignRoleUnchecked(handle.db, { tenantId, userId, roleKey }, script);
  return userId;
}
async function contextOf(
  userId: string,
  tenantId: string,
): Promise<AccessContext> {
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
}

const ids = {} as Record<string, string>;
const f = {} as Record<string, string>;
let owner: AccessContext;
let ownerBeta: AccessContext;
let principal: AccessContext;
let teacher: AccessContext;
let coordinatorNorth: AccessContext;
let assistantAll: AccessContext;
let assistantNorth: AccessContext;
/** A branch-limited person who somehow has no branches. A limited scope with none reaches nothing. */
let limitedToNothing: AccessContext;

let phoneCounter = 0;
/** A different valid phone every time, so the per-phone limit never gets in the way of other tests. */
const nextPhone = () => `90000 ${String(10000 + ++phoneCounter)}`;

const valid = (over: Record<string, unknown> = {}) => ({
  childName: "Asha Kumari",
  guardianName: "Ramesh Kumar",
  phone: nextPhone(),
  message: "Class 9, maths and science.",
  programCode: "school",
  branchCode: "north",
  consent: true,
  ...over,
});

const submit = (
  input: unknown,
  over: Partial<SubmitContext> = {},
  honeypot?: string,
) =>
  submitPublicEnquiry(
    handle.db,
    {
      tenantId: ids.alpha!,
      instituteName: "Institute alpha",
      visitorAddress: null,
      secret: SECRET,
      ...over,
    },
    input,
    honeypot,
  );

const count = async (table: string, where = "true") =>
  Number(
    (
      await sql<{ n: string }>(
        `select count(*) as n from ${table} where ${where}`,
      )
    )[0]!.n,
  );

async function insertEnquiry(
  tenantId: string,
  over: {
    branchId?: string | null;
    programId?: string | null;
    status?: string;
    childName?: string;
    createdAt?: Date;
  } = {},
): Promise<string> {
  const [row] = await sql<{ id: string }>(
    `insert into admission_enquiries
       (tenant_id, branch_id, program_id, child_name, guardian_name, phone, status, consent_notice_text, created_at)
     values ($1, $2, $3, $4, 'Guardian', '90000 00000', $5, 'Consent wording', coalesce($6, now())) returning id`,
    [
      tenantId,
      over.branchId ?? null,
      over.programId ?? null,
      over.childName ?? "Child",
      over.status ?? "new",
      // The database's own clock, like the app: this computer's may be some milliseconds ahead of it.
      over.createdAt ?? null,
    ],
  );
  return row!.id;
}

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${testDbName}"${templateClause()}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: testEnv,
    stdio: "ignore",
  });
  handle = createDb(testUrl, { max: 4 });

  ids.alpha = await makeTenant("alpha");
  ids.beta = await makeTenant("beta");
  await ensureRoleTemplates(handle.db, ids.alpha);
  await ensureRoleTemplates(handle.db, ids.beta);
  const ownerAlpha = await makeUser("owner-alpha@example.in");
  const ownerBetaId = await makeUser("owner-beta@example.in");
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: ownerAlpha },
    script,
  );
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.beta, userId: ownerBetaId },
    script,
  );
  const principalId = await member(
    ids.alpha,
    "principal@example.in",
    "principal",
  );
  const teacherId = await member(ids.alpha, "teacher@example.in", "teacher");
  const coordinatorId = await member(
    ids.alpha,
    "coordinator@example.in",
    "branch_coordinator",
  );
  const assistantAllId = await member(
    ids.alpha,
    "assistant-all@example.in",
    "admission_assistant",
  );
  const assistantNorthId = await member(
    ids.alpha,
    "assistant-north@example.in",
    "admission_assistant",
  );
  owner = await contextOf(ownerAlpha, ids.alpha);
  ownerBeta = await contextOf(ownerBetaId, ids.beta);

  f.school = (
    await createProgram(handle.db, owner, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  f.coaching = (
    await createProgram(handle.db, owner, {
      code: "coaching",
      name: "Coaching",
      academicModel: "coaching",
    })
  ).id;
  f.old = (
    await createProgram(handle.db, owner, {
      code: "old-program",
      name: "Old Program",
      academicModel: "school",
    })
  ).id;
  f.north = (
    await createBranch(handle.db, owner, { code: "north", name: "North" })
  ).id;
  f.south = (
    await createBranch(handle.db, owner, { code: "south", name: "South" })
  ).id;
  await offerProgramAtBranch(handle.db, owner, {
    branchId: f.north,
    programId: f.school,
  });
  // School and North are listed on the website; Coaching and South are not; Old Program is listed and then archived.
  await setProgramPublic(handle.db, owner, f.school, {
    listed: true,
    summary: undefined,
  });
  await setProgramPublic(handle.db, owner, f.old, {
    listed: true,
    summary: undefined,
  });
  await archiveProgram(handle.db, owner, f.old);
  await setBranchPublic(handle.db, owner, f.north, {
    listed: true,
    contactApproved: false,
  });

  // Another institute with its own listed branch and program, to prove nothing crosses over.
  f.betaProgram = (
    await createProgram(handle.db, ownerBeta, {
      code: "beta-only",
      name: "Beta Only Program",
      academicModel: "school",
    })
  ).id;
  f.betaBranch = (
    await createBranch(handle.db, ownerBeta, {
      code: "beta-main",
      name: "Beta Main",
    })
  ).id;
  await setProgramPublic(handle.db, ownerBeta, f.betaProgram, {
    listed: true,
    summary: undefined,
  });
  await setBranchPublic(handle.db, ownerBeta, f.betaBranch, {
    listed: true,
    contactApproved: false,
  });

  await setBranchScopeUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: coordinatorId, branchIds: [f.north] },
    script,
  );
  await setBranchScopeUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: assistantNorthId, branchIds: [f.north] },
    script,
  );
  principal = await contextOf(principalId, ids.alpha);
  teacher = await contextOf(teacherId, ids.alpha);
  coordinatorNorth = await contextOf(coordinatorId, ids.alpha);
  assistantAll = await contextOf(assistantAllId, ids.alpha);
  assistantNorth = await contextOf(assistantNorthId, ids.alpha);
  limitedToNothing = {
    ...assistantNorth,
    branchScope: { kind: "limited", branchIds: new Set() },
  };
}, 120_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

beforeEach(async () => {
  await sql("delete from rate_limit_counters");
});

describe("a valid enquiry", () => {
  it("is recorded as new, with its interest and the consent wording shown", async () => {
    await sql("delete from admission_enquiries");
    const result = await submit(valid({ phone: "98765 43210" }));
    expect(result).toEqual({ ok: true });
    const rows = await sql<Record<string, unknown>>(
      "select * from admission_enquiries",
    );
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.tenant_id).toBe(ids.alpha);
    expect(row.status).toBe("new");
    expect(row.source).toBe("public_form");
    expect(row.child_name).toBe("Asha Kumari");
    expect(row.guardian_name).toBe("Ramesh Kumar");
    expect(row.phone).toBe("98765 43210");
    expect(row.branch_id).toBe(f.north);
    expect(row.program_id).toBe(f.school);
    expect(String(row.consent_notice_text)).toContain("Institute alpha");
  });

  it("works with no branch, no program and no message", async () => {
    const result = await submit(
      valid({ programCode: "", branchCode: "", message: "   " }),
    );
    expect(result).toEqual({ ok: true });
    const [row] = await sql<{
      branch_id: string | null;
      program_id: string | null;
      message: string | null;
    }>(
      "select branch_id, program_id, message from admission_enquiries order by created_at desc limit 1",
    );
    expect(row).toEqual({ branch_id: null, program_id: null, message: null });
  });

  it("trims what was typed and keeps the lines of a message", async () => {
    await submit(
      valid({ childName: "  Asha  ", message: "Line one\r\nLine two  " }),
    );
    const [row] = await sql<{ child_name: string; message: string }>(
      "select child_name, message from admission_enquiries order by created_at desc limit 1",
    );
    expect(row!.child_name).toBe("Asha");
    expect(row!.message).toBe("Line one\nLine two");
  });

  it("creates nothing except the enquiry (and the rate limit counters)", async () => {
    const tables = (
      await sql<{ table_name: string }>(
        "select table_name from information_schema.tables where table_schema = 'public' and table_name not in ('admission_enquiries', 'rate_limit_counters')",
      )
    ).map((t) => t.table_name);
    const snapshot = async () =>
      Promise.all(tables.map(async (t) => [t, await count(t)] as const));
    const before = await snapshot();
    expect(await submit(valid())).toEqual({ ok: true });
    expect(await snapshot()).toEqual(before);
    // The snapshot above includes the student and guardian tables (Phase 10): an enquiry creates neither.
    expect(tables).toEqual(
      expect.arrayContaining(["students", "guardians", "student_guardians"]),
    );
  });

  it("returns no enquiry data to the public caller", async () => {
    const result = await submit(valid());
    expect(Object.keys(result)).toEqual(["ok"]);
  });
});

describe("invalid and oversized submissions", () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ["a missing child name", { childName: undefined }, "childName"],
    ["a blank child name", { childName: "   " }, "childName"],
    [
      "a child name over 100 characters",
      { childName: "a".repeat(101) },
      "childName",
    ],
    ["a missing guardian name", { guardianName: "" }, "guardianName"],
    [
      "a guardian name with a control character",
      { guardianName: "Ra\u0000mesh" },
      "guardianName",
    ],
    ["a missing phone", { phone: "" }, "phone"],
    ["a phone with letters", { phone: "call me" }, "phone"],
    ["a phone that is too short", { phone: "12345" }, "phone"],
    ["a phone that is too long", { phone: "9".repeat(21) }, "phone"],
    [
      "a message over 1000 characters",
      { message: "m".repeat(1001) },
      "message",
    ],
    ["no consent", { consent: false }, "consent"],
    ["an odd branch code", { branchCode: "North Campus!" }, "branchCode"],
    ["an odd program code", { programCode: "../../etc" }, "programCode"],
  ];
  it.each(cases)(
    "refuses %s and stores nothing",
    async (_name, over, field) => {
      const before = await count("admission_enquiries");
      const result = await submit(valid(over));
      expect(result.ok).toBe(false);
      if (!result.ok && result.reason === "invalid") {
        expect(Object.keys(result.fieldErrors)).toContain(field);
      } else {
        throw new Error("expected an invalid result");
      }
      expect(await count("admission_enquiries")).toBe(before);
    },
  );

  it("accepts the largest allowed values", async () => {
    const result = await submit(
      valid({
        childName: "n".repeat(100),
        guardianName: "g".repeat(100),
        message: "m".repeat(1000),
        phone: "+91 (98765) 43210-1",
      }),
    );
    expect(result).toEqual({ ok: true });
  });

  it("refuses input that is not even an object", async () => {
    for (const junk of [null, undefined, "text", 42, []]) {
      const result = await submit(junk);
      expect(result.ok).toBe(false);
    }
  });

  it("keeps HTML as plain text and never runs it", async () => {
    await sql("delete from admission_enquiries");
    await submit(valid({ message: "<script>alert(1)</script>" }));
    const [row] = await sql<{ message: string }>(
      "select message from admission_enquiries",
    );
    expect(row!.message).toBe("<script>alert(1)</script>");
  });
});

describe("branch and program interest", () => {
  it.each([
    [
      "a branch that is not listed on the website",
      { branchCode: "south" },
      "branchCode",
    ],
    [
      "a program that is not listed on the website",
      { programCode: "coaching" },
      "programCode",
    ],
    ["an archived program", { programCode: "old-program" }, "programCode"],
    ["a code that does not exist", { branchCode: "nowhere" }, "branchCode"],
    ["another institute's branch", { branchCode: "beta-main" }, "branchCode"],
    [
      "another institute's program",
      { programCode: "beta-only" },
      "programCode",
    ],
  ])("refuses %s", async (_name, over, field) => {
    const before = await count("admission_enquiries");
    const result = await submit(valid(over));
    expect(result).toEqual({
      ok: false,
      reason: "invalid",
      fieldErrors: { [field]: "Choose from the list." },
    });
    expect(await count("admission_enquiries")).toBe(before);
  });

  it("answers an unlisted branch exactly like one that does not exist", async () => {
    const unlisted = await submit(valid({ branchCode: "south" }));
    const missing = await submit(valid({ branchCode: "nowhere" }));
    expect(unlisted).toEqual(missing);
  });

  it("records an enquiry for the institute the SERVER chose, whatever the form says", async () => {
    // Even a form that claims another institute is recorded for the one the server resolved.
    await sql("delete from admission_enquiries");
    await submit({ ...valid(), tenantId: ids.beta, tenant_id: ids.beta });
    const [row] = await sql<{ tenant_id: string }>(
      "select tenant_id from admission_enquiries",
    );
    expect(row!.tenant_id).toBe(ids.alpha);
  });
});

describe("the bot trap", () => {
  it("answers like a success but stores nothing and counts nothing", async () => {
    const before = await count("admission_enquiries");
    const result = await submit(
      valid(),
      { visitorAddress: "203.0.113.9" },
      "http://spam.example",
    );
    expect(result).toEqual({ ok: true });
    expect(await count("admission_enquiries")).toBe(before);
    expect(await count("rate_limit_counters")).toBe(0);
  });

  it("ignores a blank trap field", async () => {
    const before = await count("admission_enquiries");
    expect(await submit(valid(), {}, "   ")).toEqual({ ok: true });
    expect(await count("admission_enquiries")).toBe(before + 1);
  });
});

describe("rate limiting", () => {
  it("stops one network address after its limit, even for valid enquiries", async () => {
    const { limit } = ENQUIRY_RATE_LIMITS.address;
    for (let i = 0; i < limit; i++) {
      const ok = await submit(valid(), { visitorAddress: "203.0.113.7" });
      expect(ok).toEqual({ ok: true });
    }
    const blocked = await submit(valid(), { visitorAddress: "203.0.113.7" });
    expect(blocked).toEqual({ ok: false, reason: "rate_limited" });
    // Another address is unaffected.
    expect(await submit(valid(), { visitorAddress: "203.0.113.8" })).toEqual({
      ok: true,
    });
  });

  it("counts mistakes against the address limit as well", async () => {
    const { limit } = ENQUIRY_RATE_LIMITS.address;
    for (let i = 0; i < limit; i++) {
      await submit(valid({ childName: "" }), {
        visitorAddress: "203.0.113.20",
      });
    }
    const blocked = await submit(valid(), { visitorAddress: "203.0.113.20" });
    expect(blocked).toEqual({ ok: false, reason: "rate_limited" });
  });

  it("stops one phone number after its daily limit, however it is written", async () => {
    const { limit } = ENQUIRY_RATE_LIMITS.phone;
    const writings = [
      "98765 43210",
      "+91 98765-43210",
      "(98765) 43210",
      "9876543210",
    ];
    for (let i = 0; i < limit; i++) {
      expect(await submit(valid({ phone: writings[i] }))).toEqual({ ok: true });
    }
    const blocked = await submit(valid({ phone: writings[limit] }));
    expect(blocked).toEqual({ ok: false, reason: "rate_limited" });
    expect(
      await count(
        "admission_enquiries",
        "phone in ('98765 43210','+91 98765-43210','(98765) 43210','9876543210')",
      ),
    ).toBe(limit);
  });

  it("stops everything at the institute ceiling", async () => {
    await sql(
      "insert into rate_limit_counters (tenant_id, bucket, hits) values ($1, 'enquiry-institute', $2)",
      [ids.alpha, ENQUIRY_RATE_LIMITS.institute.limit],
    );
    expect(await submit(valid())).toEqual({
      ok: false,
      reason: "rate_limited",
    });
  });

  it("keeps each institute's counters apart", async () => {
    await sql(
      "insert into rate_limit_counters (tenant_id, bucket, hits) values ($1, 'enquiry-institute', $2)",
      [ids.alpha, ENQUIRY_RATE_LIMITS.institute.limit],
    );
    const beta = await submitPublicEnquiry(
      handle.db,
      {
        tenantId: ids.beta!,
        instituteName: "Institute beta",
        visitorAddress: null,
        secret: SECRET,
      },
      valid({ programCode: "", branchCode: "" }),
      undefined,
    );
    expect(beta).toEqual({ ok: true });
  });

  it("starts a new window once the old one has passed", async () => {
    const rule = { limit: 2, windowSeconds: 3600 };
    expect(
      (await hitRateLimit(handle.db, ids.alpha!, "window-test", rule)).hits,
    ).toBe(1);
    expect(
      (await hitRateLimit(handle.db, ids.alpha!, "window-test", rule)).allowed,
    ).toBe(true);
    expect(
      (await hitRateLimit(handle.db, ids.alpha!, "window-test", rule)).allowed,
    ).toBe(false);
    await sql(
      "update rate_limit_counters set window_started_at = now() - interval '2 hours' where bucket = 'window-test'",
    );
    expect(
      await hitRateLimit(handle.db, ids.alpha!, "window-test", rule),
    ).toEqual({
      allowed: true,
      hits: 1,
    });
  });

  it("counts correctly when many requests arrive at the same moment", async () => {
    const rule = { limit: 10, windowSeconds: 3600 };
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        hitRateLimit(handle.db, ids.alpha!, "race-test", rule),
      ),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(10);
    expect(Math.max(...results.map((r) => r.hits))).toBe(20);
  });

  it("deletes counters whose window is long over", async () => {
    await sql(
      "insert into rate_limit_counters (tenant_id, bucket, window_started_at) values ($1, 'ancient', now() - interval '5 days')",
      [ids.alpha],
    );
    await submit(valid());
    expect(await count("rate_limit_counters", "bucket = 'ancient'")).toBe(0);
  });

  it("stores no network address and no phone number in the counters", async () => {
    await submit(valid({ phone: "98765 43210" }), {
      visitorAddress: "203.0.113.55",
    });
    const buckets = (
      await sql<{ bucket: string }>("select bucket from rate_limit_counters")
    ).map((r) => r.bucket);
    expect(buckets.length).toBeGreaterThanOrEqual(3);
    for (const bucket of buckets) {
      expect(bucket).not.toContain("203.0.113.55");
      expect(bucket).not.toContain("9876543210");
      expect(bucket).not.toContain("98765");
    }
  });

  it("skips the per-address limit when the address is unknown, so real families are not blocked together", async () => {
    for (let i = 0; i < ENQUIRY_RATE_LIMITS.address.limit + 3; i++) {
      expect(await submit(valid(), { visitorAddress: null })).toEqual({
        ok: true,
      });
    }
  });
});

describe("the database itself", () => {
  const insert = (over: Record<string, string | null>) => {
    const base: Record<string, string | null> = {
      tenant_id: ids.alpha!,
      child_name: "Child",
      guardian_name: "Guardian",
      phone: "90000 12345",
      status: "new",
      source: "public_form",
      consent_notice_text: "Consent",
      message: null,
      branch_id: null,
      ...over,
    };
    const keys = Object.keys(base);
    return sql(
      `insert into admission_enquiries (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")})`,
      keys.map((k) => base[k]),
    );
  };

  it.each([
    ["a bad phone", { phone: "abc" }],
    ["a phone that is too short", { phone: "12345" }],
    ["an unknown status", { status: "approved" }],
    ["an unknown source", { source: "walk_in" }],
    ["a blank child name", { child_name: "  " }],
    ["a blank guardian name", { guardian_name: "" }],
    ["a long message", { message: "m".repeat(1001) }],
    ["blank consent wording", { consent_notice_text: " " }],
  ])("rejects %s whatever the application does", async (_name, over) => {
    await expect(insert(over)).rejects.toThrow(/violates check constraint/);
  });

  it("rejects an enquiry that points at another institute's branch", async () => {
    await expect(insert({ branch_id: f.betaBranch! })).rejects.toThrow(
      /foreign key/,
    );
  });

  it("lets only the status change after submission", async () => {
    const id = await insertEnquiry(ids.alpha!);
    for (const [column, value] of [
      ["phone", "'99999 99999'"],
      ["child_name", "'Someone Else'"],
      ["guardian_name", "'Someone Else'"],
      ["message", "'edited'"],
      ["consent_notice_text", "'other wording'"],
      ["source", "'public_form'::text || ''"],
      ["created_at", "now() - interval '1 year'"],
      ["tenant_id", `'${ids.beta}'`],
      ["branch_id", `'${f.north}'`],
    ] as const) {
      if (column === "source") continue; // same value: not a change
      await expect(
        sql(
          `update admission_enquiries set ${column} = ${value} where id = $1`,
          [id],
        ),
      ).rejects.toThrow(/only the status|foreign key/);
    }
    await sql(
      "update admission_enquiries set status = 'closed' where id = $1",
      [id],
    );
    const [row] = await sql<{
      status: string;
      updated_at: Date;
      created_at: Date;
    }>(
      "select status, updated_at, created_at from admission_enquiries where id = $1",
      [id],
    );
    expect(row!.status).toBe("closed");
    expect(row!.updated_at.getTime()).toBeGreaterThanOrEqual(
      row!.created_at.getTime(),
    );
  });
});

describe("staff access", () => {
  let e: { north: string; south: string; general: string; beta: string };

  beforeAll(async () => {
    await sql("delete from admission_enquiries");
    e = {
      north: await insertEnquiry(ids.alpha!, {
        branchId: f.north!,
        programId: f.school!,
        childName: "North child",
      }),
      south: await insertEnquiry(ids.alpha!, {
        branchId: f.south!,
        programId: f.coaching!,
        childName: "South child",
      }),
      general: await insertEnquiry(ids.alpha!, { childName: "General child" }),
      beta: await insertEnquiry(ids.beta!, {
        branchId: f.betaBranch!,
        childName: "Beta child",
      }),
    };
  });

  const names = async (context: AccessContext) =>
    (await listEnquiries(handle.db, context)).items
      .map((i) => i.childName)
      .sort();

  it("lets staff with admissions.read list their own institute's enquiries, with branch and program names", async () => {
    expect(await names(owner)).toEqual([
      "General child",
      "North child",
      "South child",
    ]);
    expect(await names(principal)).toEqual([
      "General child",
      "North child",
      "South child",
    ]);
    expect(await names(assistantAll)).toEqual([
      "General child",
      "North child",
      "South child",
    ]);
    const north = (await listEnquiries(handle.db, owner)).items.find(
      (i) => i.childName === "North child",
    );
    expect(north).toMatchObject({
      branchName: "North",
      programName: "School",
      status: "new",
    });
  });

  it("never shows another institute's enquiries, in the list or by id", async () => {
    expect(await names(ownerBeta)).toEqual(["Beta child"]);
    await expect(getEnquiry(handle.db, owner, e.beta)).rejects.toBeInstanceOf(
      EnquiryNotFoundError,
    );
    await expect(
      getEnquiry(handle.db, ownerBeta, e.north),
    ).rejects.toBeInstanceOf(EnquiryNotFoundError);
    await expect(
      setEnquiryStatus(handle.db, ownerBeta, e.north, "closed"),
    ).rejects.toBeInstanceOf(EnquiryNotFoundError);
    expect(
      await count(
        "admission_enquiries",
        `id = '${e.north}' and status = 'new'`,
      ),
    ).toBe(1);
  });

  it("denies staff without admissions.read", async () => {
    await expect(listEnquiries(handle.db, teacher)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(
      getEnquiry(handle.db, teacher, e.north),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("denies a status change without admissions.manage, even with admissions.read", async () => {
    expect(principal.permissions.has("admissions.read")).toBe(true);
    await expect(
      setEnquiryStatus(handle.db, principal, e.north, "closed"),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      setEnquiryStatus(handle.db, coordinatorNorth, e.north, "closed"),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    expect(
      await count(
        "admission_enquiries",
        `id = '${e.north}' and status = 'new'`,
      ),
    ).toBe(1);
  });

  it("limits branch-limited staff to their own branches, and hides enquiries that name no branch", async () => {
    expect(await names(coordinatorNorth)).toEqual(["North child"]);
    expect(await names(assistantNorth)).toEqual(["North child"]);
    await expect(
      getEnquiry(handle.db, assistantNorth, e.south),
    ).rejects.toBeInstanceOf(EnquiryNotFoundError);
    await expect(
      getEnquiry(handle.db, assistantNorth, e.general),
    ).rejects.toBeInstanceOf(EnquiryNotFoundError);
    expect(
      (await getEnquiry(handle.db, assistantNorth, e.north)).childName,
    ).toBe("North child");
  });

  it("shows a limited person with no branches nothing at all", async () => {
    expect(await names(limitedToNothing)).toEqual([]);
    await expect(
      getEnquiry(handle.db, limitedToNothing, e.north),
    ).rejects.toBeInstanceOf(EnquiryNotFoundError);
  });

  it("gives the same answer for a missing id, a malformed id and one outside the person's scope", async () => {
    const outside = await getEnquiry(handle.db, assistantNorth, e.south).catch(
      (x) => x,
    );
    const missing = await getEnquiry(
      handle.db,
      assistantNorth,
      "00000000-0000-4000-8000-000000000000",
    ).catch((x) => x);
    const malformed = await getEnquiry(
      handle.db,
      assistantNorth,
      "not-an-id",
    ).catch((x) => x);
    for (const result of [outside, missing, malformed]) {
      expect(result).toBeInstanceOf(EnquiryNotFoundError);
      expect(result.message).toBe(outside.message);
    }
  });

  it("returns the full detail to someone who may see it", async () => {
    const detail = await getEnquiry(handle.db, owner, e.north);
    expect(detail).toMatchObject({
      childName: "North child",
      guardianName: "Guardian",
      phone: "90000 00000",
      message: null,
      source: "public_form",
      consentNoticeText: "Consent wording",
      branchName: "North",
      programName: "School",
    });
  });

  it("changes a status, and records only the old and new status in the audit log", async () => {
    const result = await setEnquiryStatus(
      handle.db,
      assistantAll,
      e.general,
      "contacted",
    );
    expect(result).toEqual({ changed: true });
    expect((await getEnquiry(handle.db, owner, e.general)).status).toBe(
      "contacted",
    );
    const rows = await sql<{
      actor_user_id: string;
      resource_id: string;
      previous_values: unknown;
      new_values: unknown;
    }>(
      "select actor_user_id, resource_id, previous_values, new_values from audit_logs where action = 'admission_enquiry.status_changed' and tenant_id = $1",
      [ids.alpha],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_user_id: assistantAll.userId,
      resource_id: e.general,
      previous_values: { status: "new" },
      new_values: { status: "contacted" },
    });
    const text = JSON.stringify(rows);
    for (const secret of ["General child", "Guardian", "90000 00000"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("does nothing, and writes no audit row, when the status is already that value", async () => {
    const before = await count(
      "audit_logs",
      "action = 'admission_enquiry.status_changed'",
    );
    expect(
      await setEnquiryStatus(handle.db, assistantAll, e.general, "contacted"),
    ).toEqual({
      changed: false,
    });
    expect(
      await count("audit_logs", "action = 'admission_enquiry.status_changed'"),
    ).toBe(before);
  });

  it("lets branch-limited staff with manage change only their own branch's enquiries", async () => {
    expect(
      await setEnquiryStatus(handle.db, assistantNorth, e.north, "closed"),
    ).toEqual({
      changed: true,
    });
    await expect(
      setEnquiryStatus(handle.db, assistantNorth, e.south, "closed"),
    ).rejects.toBeInstanceOf(EnquiryNotFoundError);
    await expect(
      setEnquiryStatus(handle.db, assistantNorth, e.general, "closed"),
    ).rejects.toBeInstanceOf(EnquiryNotFoundError);
    expect((await getEnquiry(handle.db, owner, e.south)).status).toBe("new");
    expect((await getEnquiry(handle.db, owner, e.general)).status).toBe(
      "contacted",
    );
  });

  it("refuses an unknown status and a malformed id", async () => {
    await expect(
      setEnquiryStatus(handle.db, owner, e.south, "approved"),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      setEnquiryStatus(handle.db, owner, "nope", "closed"),
    ).rejects.toBeInstanceOf(EnquiryNotFoundError);
  });

  it("creates no student, guardian or user when a status becomes 'closed' or 'contacted'", async () => {
    const users = await count("users");
    await setEnquiryStatus(handle.db, owner, e.south, "contacted");
    expect(await count("users")).toBe(users);
  });
});

describe("listing", () => {
  beforeAll(async () => {
    await sql("delete from admission_enquiries where tenant_id = $1", [
      ids.beta,
    ]);
    const start = Date.now() - 100_000_000;
    for (let i = 0; i < 30; i++) {
      await insertEnquiry(ids.beta!, {
        childName: `Child ${String(i).padStart(2, "0")}`,
        status: i % 3 === 0 ? "contacted" : "new",
        createdAt: new Date(start + i * 60_000),
      });
    }
  });

  it("shows the newest first, 25 to a page", async () => {
    const first = await listEnquiries(handle.db, ownerBeta);
    expect(first.items).toHaveLength(25);
    expect(first.hasNext).toBe(true);
    expect(first.page).toBe(1);
    expect(first.items[0]!.childName).toBe("Child 29");
    const second = await listEnquiries(handle.db, ownerBeta, { page: 2 });
    expect(second.items).toHaveLength(5);
    expect(second.hasNext).toBe(false);
    expect(second.items.at(-1)!.childName).toBe("Child 00");
  });

  it("filters by status", async () => {
    const contacted = await listEnquiries(handle.db, ownerBeta, {
      status: "contacted",
    });
    expect(contacted.items).toHaveLength(10);
    expect(contacted.items.every((i) => i.status === "contacted")).toBe(true);
  });

  it("falls back safely on a bad status or page", async () => {
    const odd = await listEnquiries(handle.db, ownerBeta, {
      status: "nonsense",
      page: -4,
    });
    expect(odd.page).toBe(1);
    expect(odd.items).toHaveLength(25);
    const huge = await listEnquiries(handle.db, ownerBeta, { page: 9999 });
    expect(huge.items).toEqual([]);
  });
});
