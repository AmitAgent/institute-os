import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import {
  confirmNewStudent,
  linkExistingStudent,
} from "@/modules/admissions/application-duplicates";
import {
  activateApplication,
  approveApplication,
  submitApplication,
} from "@/modules/admissions/application-workflow";
import {
  createApplication,
  selectBranchProgram,
} from "@/modules/admissions/applications";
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
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import {
  cancelFeeInvoice,
  ConcessionError,
  createConcessionType,
  createFeeHead,
  createFeeStructure,
  endConcession,
  generateFeeInvoice,
  getFeeInvoice,
  listConcessionsForAccount,
  listFeeHeads,
  monthlyMoneyOut,
} from "@/modules/finance";
import {
  cancelApproval,
  decideApproval,
  proposeConcession,
  saveApprovalPolicy,
} from "@/modules/tasks-approvals/approvals";
import { templateClause } from "./template-db";

/**
 * Phase 43 acceptance tests (ADR-0051) on a real, throwaway PostgreSQL database: concessions apply only once approved,
 * only to invoices generated afterwards, never below zero; the approval policy and its limit; ending; audit; tenant
 * isolation and wrong-role refusal.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_p43_${process.pid}_${Date.now()}`;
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

let handle: DbHandle;
const script = { userId: null, source: "script" as const };
const ids = {} as Record<string, string>;
let owner: AccessContext;
let ownerBeta: AccessContext;
let accountant: AccessContext; // fees.read, fees.manage, fees.collect; every branch
let collectorSouth: AccessContext; // fees.read + fees.collect only, limited to south
let principal: AccessContext; // fees.read only
let teacher: AccessContext; // no fee permission
let current = ""; // this month, YYYY-MM, institute time zone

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
async function member(tenantId: string, email: string, roleKey: string) {
  const userId = await makeUser(email);
  await grantMembershipUnchecked(handle.db, { tenantId, userId }, script);
  await assignRoleUnchecked(handle.db, { tenantId, userId, roleKey }, script);
  return userId;
}
function shift(period: string, months: number): string {
  const [y, m] = period.split("-").map(Number);
  const index = y! * 12 + (m! - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}
async function contextOf(userId: string, tenantId: string) {
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
}

let child = 0;
/** A new student enrolled at `pairId`; returns the enrollment, student and fee account. */
async function enrol(
  context: AccessContext,
  pairId: string,
  existingStudentId?: string,
  applicantName?: string,
) {
  const { id } = await createApplication(handle.db, context, {
    applicantName: applicantName ?? `Payment Child ${++child}`,
    dateOfBirth: "2014-06-30",
    guardianName: `Payment Guardian ${child}`,
    guardianPhone: "90000 12345",
  });
  if (existingStudentId) {
    await linkExistingStudent(handle.db, context, id, existingStudentId);
  } else {
    await confirmNewStudent(handle.db, context, id);
  }
  await selectBranchProgram(handle.db, context, id, pairId);
  await submitApplication(handle.db, context, id);
  await approveApplication(handle.db, context, id);
  const { enrollmentId } = await activateApplication(handle.db, context, id);
  const [account] = await sql<{ id: string; student_id: string }>(
    "select a.id, e.student_id from fee_accounts a join student_enrollments e on e.id = a.enrollment_id where a.enrollment_id = $1",
    [enrollmentId],
  );
  return {
    enrollmentId,
    accountId: account!.id,
    studentId: account!.student_id,
  };
}
const invoice = async (accountId: string, period?: string) => {
  const result = await generateFeeInvoice(handle.db, owner, {
    feeAccountId: accountId,
    ...(period ? { period } : {}),
  });
  if (result.status === "nothing_due") throw new Error("nothing due");
  return result.invoiceId;
};

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${testDbName}"${templateClause()}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: testEnv,
    stdio: "ignore",
  });
  handle = createDb(testUrl, { max: 16 });

  ids.alpha = await makeTenant("alpha");
  ids.beta = await makeTenant("beta");
  await ensureRoleTemplates(handle.db, ids.alpha);
  await ensureRoleTemplates(handle.db, ids.beta);
  const ownerAlphaId = await makeUser("owner-alpha@example.in");
  const ownerBetaId = await makeUser("owner-beta@example.in");
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: ownerAlphaId },
    script,
  );
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.beta, userId: ownerBetaId },
    script,
  );
  owner = await contextOf(ownerAlphaId, ids.alpha);
  ownerBeta = await contextOf(ownerBetaId, ids.beta);
  const [now] = await sql<{ p: string; d: string }>(
    "select to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM') as p, to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as d",
  );
  current = now!.p;

  ids.north = (
    await createBranch(handle.db, owner, { code: "north", name: "North" })
  ).id;
  ids.south = (
    await createBranch(handle.db, owner, { code: "south", name: "South" })
  ).id;
  ids.school = (
    await createProgram(handle.db, owner, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  ids.coaching = (
    await createProgram(handle.db, owner, {
      code: "coaching",
      name: "Coaching",
      academicModel: "coaching",
    })
  ).id;
  ids.pNorthSchool = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.north,
      programId: ids.school,
    })
  ).id;
  ids.pSouthCoaching = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.south,
      programId: ids.coaching,
    })
  ).id;
  ids.betaBranch = (
    await createBranch(handle.db, ownerBeta, { code: "main", name: "Main" })
  ).id;
  ids.betaProgram = (
    await createProgram(handle.db, ownerBeta, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  ids.pBeta = (
    await offerProgramAtBranch(handle.db, ownerBeta, {
      branchId: ids.betaBranch,
      programId: ids.betaProgram,
    })
  ).id;

  const tuition = (await createFeeHead(handle.db, owner, { name: "Tuition" }))
    .id;
  const admission = (
    await createFeeHead(handle.db, owner, { name: "Admission" })
  ).id;
  const recurring = {
    scheduleKind: "recurring" as const,
    intervalMonths: 1,
  };
  // North school: 1,000.00 a month plus a one-time 2,500.50. South coaching: 3,000.00 a month.
  await createFeeStructure(handle.db, owner, {
    feeHeadId: tuition,
    branchProgramId: ids.pNorthSchool,
    name: "School tuition",
    amount: "1000",
    ...recurring,
  });
  await createFeeStructure(handle.db, owner, {
    feeHeadId: admission,
    branchProgramId: ids.pNorthSchool,
    name: "Admission",
    amount: "2500.50",
    scheduleKind: "one_time",
  });
  await createFeeStructure(handle.db, owner, {
    feeHeadId: tuition,
    branchProgramId: ids.pSouthCoaching,
    name: "Coaching tuition",
    amount: "3000",
    ...recurring,
  });
  const betaHead = (
    await createFeeHead(handle.db, ownerBeta, { name: "Tuition" })
  ).id;
  await createFeeStructure(handle.db, ownerBeta, {
    feeHeadId: betaHead,
    branchProgramId: ids.pBeta,
    name: "Beta tuition",
    amount: "700",
    ...recurring,
  });

  const accountantId = await member(
    ids.alpha,
    "accountant@example.in",
    "accountant",
  );
  const principalId = await member(
    ids.alpha,
    "principal@example.in",
    "principal",
  );
  const teacherId = await member(ids.alpha, "teacher@example.in", "teacher");
  const [role] = await sql<{ id: string }>(
    "insert into roles (tenant_id, key, name) values ($1, 'collector', 'Fee collector') returning id",
    [ids.alpha],
  );
  await sql(
    "insert into role_permissions (tenant_id, role_id, permission_id) select $1, $2, id from permissions where key in ('fees.read', 'fees.collect')",
    [ids.alpha, role!.id],
  );
  const collectorId = await member(
    ids.alpha,
    "collector@example.in",
    "collector",
  );
  await setBranchScopeUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: collectorId, branchIds: [ids.south] },
    script,
  );
  accountant = await contextOf(accountantId, ids.alpha);
  collectorSouth = await contextOf(collectorId, ids.alpha);
  principal = await contextOf(principalId, ids.alpha);
  teacher = await contextOf(teacherId, ids.alpha);
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

let sibling = "";
let tuitionHead = "";
const concession = (accountId: string, extra: Record<string, string> = {}) => ({
  feeAccountId: accountId,
  typeId: sibling,
  feeHeadId: tuitionHead,
  basis: "percent" as const,
  percent: "10",
  fromMonth: current,
  reason: "Second child in the school",
  ...extra,
});
const auditCount = async (action: string, resourceId: string) =>
  Number(
    (
      await sql<{ n: string }>(
        "select count(*) as n from audit_logs where action = $1 and resource_id = $2",
        [action, resourceId],
      )
    )[0]!.n,
  );
const concessionTotal = async (invoiceId: string) =>
  Number(
    (
      await sql<{ n: string }>(
        "select coalesce(sum(amount_paise), 0) as n from fee_invoice_items where invoice_id = $1 and kind = 'concession'",
        [invoiceId],
      )
    )[0]!.n,
  );

describe("concessions", () => {
  beforeAll(async () => {
    sibling = (
      await createConcessionType(handle.db, owner, {
        name: "Sibling",
        category: "sibling",
      })
    ).id;
    tuitionHead = (await listFeeHeads(handle.db, owner)).find(
      (h) => h.name === "Tuition",
    )!.id;
  });

  it("an accountant's proposal waits; unapproved never reaches an invoice; approval applies to later invoices only", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const before = await invoice(accountId);
    const proposal = await proposeConcession(
      handle.db,
      accountant,
      concession(accountId, { fromMonth: shift(current, -1) }),
    );
    expect(proposal.status).toBe("pending");
    await cancelFeeInvoice(handle.db, owner, {
      invoiceId: before,
      reason: "Make it again",
    });
    // Still unapproved: the regenerated invoice has no concession.
    const stillFull = await invoice(accountId);
    expect(await concessionTotal(stillFull)).toBe(0);
    // The accountant cannot approve their own; the owner can.
    await expect(
      decideApproval(handle.db, accountant, proposal.requestId!, "approve"),
    ).rejects.toThrow();
    await decideApproval(handle.db, owner, proposal.requestId!, "approve");
    // The invoice made before approval never changes.
    expect(await concessionTotal(stillFull)).toBe(0);
    const next = await invoice(accountId, shift(current, 1));
    expect(await concessionTotal(next)).toBe(-10000);
    const view = (await getFeeInvoice(handle.db, owner, next))!;
    expect(view.totalPaise).toBe(90000);
    expect(view.items.find((i) => i.kind === "concession")!.description).toBe(
      "Concession: Sibling",
    );
    expect(
      await auditCount("fee_concession.proposed", proposal.concessionId),
    ).toBe(1);
    expect(
      await auditCount("fee_concession.approved", proposal.concessionId),
    ).toBe(1);
  });

  it("the owner grants at once without a policy; ending stops later invoices; ending twice is a no-op", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const granted = await proposeConcession(
      handle.db,
      owner,
      concession(accountId, { basis: "fixed", amount: "250", percent: "" }),
    );
    expect(granted.status).toBe("applied");
    const first = await invoice(accountId);
    expect(await concessionTotal(first)).toBe(-25000);
    expect(
      (
        await endConcession(handle.db, accountant, {
          concessionId: granted.concessionId,
          reason: "Sibling left",
        })
      ).status,
    ).toBe("ended");
    expect(
      (
        await endConcession(handle.db, owner, {
          concessionId: granted.concessionId,
          reason: "Sibling left",
        })
      ).status,
    ).toBe("already_ended");
    const later = await invoice(accountId, shift(current, 1));
    expect(await concessionTotal(later)).toBe(0);
    expect(await concessionTotal(first)).toBe(-25000);
    expect(await auditCount("fee_concession.ended", granted.concessionId)).toBe(
      1,
    );
    const [list] = await listConcessionsForAccount(handle.db, owner, accountId);
    expect(list!.status).toBe("ended");
  });

  it("never takes a fee below zero", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    await proposeConcession(
      handle.db,
      owner,
      concession(accountId, { percent: "70" }),
    );
    await proposeConcession(
      handle.db,
      owner,
      concession(accountId, { percent: "70" }),
    );
    const id = await invoice(accountId);
    const view = (await getFeeInvoice(handle.db, owner, id))!;
    const tuition = view.items.filter((i) => i.feeHeadId === tuitionHead);
    expect(tuition.reduce((s, i) => s + i.amountPaise, 0)).toBe(0);
    expect(view.totalPaise).toBeGreaterThanOrEqual(0);
  });

  it("the database refuses an unapproved or over-large concession line, and changing or deleting a concession", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const pending = await proposeConcession(
      handle.db,
      accountant,
      concession(accountId),
    );
    const id = await invoice(accountId);
    const insert = (concessionId: string, amount: number) =>
      sql(
        `insert into fee_invoice_items (tenant_id, invoice_id, fee_account_id, period_month, fee_head_id, fee_structure_id, description, amount_paise, due_on, kind, concession_id)
         select tenant_id, invoice_id, fee_account_id, period_month, fee_head_id, fee_structure_id, 'Concession: x', $2, due_on, 'concession', $3
         from fee_invoice_items where invoice_id = $1 and fee_head_id = $4 and kind = 'charge'`,
        [id, amount, concessionId, tuitionHead],
      );
    await expect(insert(pending.concessionId, -100)).rejects.toThrow(
      /approved concession/,
    );
    await decideApproval(handle.db, owner, pending.requestId!, "approve");
    await expect(insert(pending.concessionId, -999999999)).rejects.toThrow(
      /below zero/,
    );
    await expect(
      sql("update fee_concessions set amount_paise = 1 where id = $1", [
        pending.concessionId,
      ]),
    ).rejects.toThrow(/never change/);
    await expect(
      sql("delete from fee_concessions where id = $1", [pending.concessionId]),
    ).rejects.toThrow(/never deleted/);
  });

  it("rejecting or withdrawing closes the concession", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const a = await proposeConcession(
      handle.db,
      accountant,
      concession(accountId),
    );
    await decideApproval(
      handle.db,
      owner,
      a.requestId!,
      "reject",
      "Not eligible",
    );
    const b = await proposeConcession(
      handle.db,
      accountant,
      concession(accountId),
    );
    await cancelApproval(handle.db, accountant, b.requestId!);
    const statuses = (
      await listConcessionsForAccount(handle.db, owner, accountId)
    ).map((c) => [c.id, c.status]);
    expect(statuses).toEqual(
      expect.arrayContaining([
        [a.concessionId, "rejected"],
        [b.concessionId, "cancelled"],
      ]),
    );
    expect(await concessionTotal(await invoice(accountId))).toBe(0);
  });

  it("with a policy, concessions up to the limit apply at once and larger ones wait", async () => {
    await saveApprovalPolicy(handle.db, owner, {
      action: "fee_concession",
      active: true,
      allowSelfApproval: false,
      limitPaise: 15000,
    });
    try {
      const { accountId } = await enrol(owner, ids.pNorthSchool);
      // 10% of 1,000 = 100: within 150.
      expect(
        (await proposeConcession(handle.db, accountant, concession(accountId)))
          .status,
      ).toBe("applied");
      // 20% = 200: above; even the owner waits (no self-approval).
      const big = await proposeConcession(
        handle.db,
        owner,
        concession(accountId, { percent: "20" }),
      );
      expect(big.status).toBe("pending");
      await expect(
        decideApproval(handle.db, owner, big.requestId!, "approve"),
      ).rejects.toMatchObject({ reason: "self" });
    } finally {
      await saveApprovalPolicy(handle.db, owner, {
        action: "fee_concession",
        active: false,
        allowSelfApproval: false,
      });
    }
  });

  it("a one-time waiver is for one month; the report counts concessions", async () => {
    const { id: waiver } = await createConcessionType(handle.db, owner, {
      name: "Festival waiver",
      category: "one_time_waiver",
    });
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    await expect(
      proposeConcession(
        handle.db,
        owner,
        concession(accountId, { typeId: waiver, toMonth: shift(current, 2) }),
      ),
    ).rejects.toBeInstanceOf(ConcessionError);
    await proposeConcession(
      handle.db,
      owner,
      concession(accountId, { typeId: waiver, percent: "100" }),
    );
    expect(await concessionTotal(await invoice(accountId))).toBe(-100000);
    expect(
      await concessionTotal(await invoice(accountId, shift(current, 1))),
    ).toBe(0);
    const [month] = await monthlyMoneyOut(handle.db, owner, {
      from: current,
      to: current,
    });
    expect(month!.concessionsPaise).toBeGreaterThanOrEqual(100000);
  });

  it("refuses the wrong roles, other branches and other institutes", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    await expect(
      proposeConcession(handle.db, principal, concession(accountId)),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      proposeConcession(handle.db, teacher, concession(accountId)),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      proposeConcession(handle.db, ownerBeta, concession(accountId)),
    ).rejects.toThrow();
    await expect(
      createConcessionType(handle.db, accountant, {
        name: "Merit",
        category: "merit",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    expect(
      await listConcessionsForAccount(handle.db, ownerBeta, accountId),
    ).toEqual([]);
    expect(
      await listConcessionsForAccount(handle.db, collectorSouth, accountId),
    ).toEqual([]);
  });
});
