import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { templateClause } from "./template-db";

vi.mock("server-only", () => ({}));

import { MockGateway } from "@/integrations/payments/mock";
import { createDb, type DbHandle } from "@/lib/db";
import { confirmNewStudent } from "@/modules/admissions/application-duplicates";
import {
  activateApplication,
  approveApplication,
  submitApplication,
} from "@/modules/admissions/application-workflow";
import {
  createApplication,
  selectBranchProgram,
} from "@/modules/admissions/applications";
import {
  createFeeHead,
  createFeeStructure,
  decideRefund,
  generateFeeInvoice,
  MoneyOutError,
  recordPayment,
  requestRefund,
} from "@/modules/finance";
import {
  handleGatewayWebhook,
  listOnlineActivity,
  onlineSettlementReport,
  OnlinePaymentError,
  sendGatewayRefunds,
} from "@/modules/finance/online";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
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
  confirmOnlinePayment,
  getMyChildFees,
  startOnlinePayment,
  startOverduePayment,
} from "@/modules/parent-portal";
import { institutionToday } from "@/modules/staff";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { createGuardianPortalAccess } from "@/modules/students/portal-access";

/**
 * Phase 49 acceptance tests (ADR-0057) on a real, throwaway PostgreSQL database with the in-memory gateway: the
 * amount comes from the invoice on the server; the checkout and the signed webhook both record the payment once,
 * through the normal path (receipt, WhatsApp, allocation, audit); money that arrives unexpectedly is kept; refunds go
 * through the audited path and then the gateway; settlement reconciliation; tenant isolation and wrong roles.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_p49_${process.pid}_${Date.now()}`;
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
let accountant: AccessContext;
let teacher: AccessContext;
let parent: AccessContext;
let otherParent: AccessContext;
let TODAY: string;
const gateway = new MockGateway();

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
async function contextOf(userId: string, tenantId: string) {
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
}
async function member(tenantId: string, email: string, roleKey: string) {
  const userId = await makeUser(email);
  await grantMembershipUnchecked(handle.db, { tenantId, userId }, script);
  await assignRoleUnchecked(handle.db, { tenantId, userId, roleKey }, script);
  return contextOf(userId, tenantId);
}
const accounts = {
  findOrCreateUser: async ({ email }: { email: string }) => {
    const [found] = await sql<{ id: string }>(
      "select id from users where email = $1",
      [email],
    );
    return found
      ? { id: found.id, created: false }
      : { id: await makeUser(email), created: true };
  },
  sendSetupLink: async () => undefined,
};
let applicant = 0;
async function enrol(name: string) {
  const { id } = await createApplication(handle.db, owner, {
    applicantName: name,
    dateOfBirth: "2014-06-30",
    guardianName: `Applicant Guardian ${++applicant}`,
    guardianPhone: "90000 12345",
  });
  await confirmNewStudent(handle.db, owner, id);
  await selectBranchProgram(handle.db, owner, id, ids.pair!);
  await submitApplication(handle.db, owner, id);
  await approveApplication(handle.db, owner, id);
  const { enrollmentId } = await activateApplication(handle.db, owner, id);
  const [row] = await sql<{ student_id: string; account_id: string }>(
    "select e.student_id, a.id as account_id from student_enrollments e join fee_accounts a on a.enrollment_id = e.id where e.id = $1",
    [enrollmentId],
  );
  const invoice = await generateFeeInvoice(handle.db, owner, {
    feeAccountId: row!.account_id,
  });
  if (invoice.status === "nothing_due") throw new Error("nothing due");
  return {
    studentId: row!.student_id,
    accountId: row!.account_id,
    invoiceId: invoice.invoiceId,
  };
}
async function parentOf(studentIds: string[], email: string) {
  const { id: guardianId } = await createGuardian(handle.db, owner, {
    fullName: `Parent ${email.split("@")[0]}`,
    phone: "98765 43210",
  });
  for (const studentId of studentIds) {
    const { id: linkId } = await linkGuardian(handle.db, owner, {
      studentId,
      guardianId,
      details: {
        relationshipType: "mother",
        isPrimaryContact: true,
        mayReceiveMessages: true,
        permittedAccess: ["fees"],
      },
    });
    await verifyLink(handle.db, owner, linkId, "in_person");
  }
  await createGuardianPortalAccess(handle.db, owner, accounts, guardianId, {
    email,
  });
  const [user] = await sql<{ id: string }>(
    "select id from users where email = $1",
    [email],
  );
  return contextOf(user!.id, ids.alpha!);
}
const webhook = (
  event: string,
  entity: Record<string, unknown>,
  eventId?: string,
) => {
  const call = gateway.webhook(event, entity, eventId);
  return handleGatewayWebhook(
    handle.db,
    owner.tenantId,
    gateway,
    call.raw,
    call.signature,
    call.eventId,
  );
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
  handle = createDb(testUrl, { max: 8 });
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
  accountant = await member(ids.alpha, "accounts@example.in", "accountant");
  teacher = await member(ids.alpha, "teacher@example.in", "teacher");
  TODAY = await institutionToday(handle.db, ids.alpha);

  const branch = (
    await createBranch(handle.db, owner, { code: "north", name: "North" })
  ).id;
  const program = (
    await createProgram(handle.db, owner, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  ids.pair = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: branch,
      programId: program,
    })
  ).id;
  const tuition = (await createFeeHead(handle.db, owner, { name: "Tuition" }))
    .id;
  await createFeeStructure(handle.db, owner, {
    feeHeadId: tuition,
    branchProgramId: ids.pair,
    name: "School tuition",
    amount: "1000",
    scheduleKind: "recurring",
    intervalMonths: 1,
  });
  const a = await enrol("Student Aarav");
  const b = await enrol("Student Bela");
  const c = await enrol("Student Chetan");
  Object.assign(ids, {
    studentA: a.studentId,
    invoiceA: a.invoiceId,
    accountA: a.accountId,
    studentB: b.studentId,
    invoiceB: b.invoiceId,
    studentC: c.studentId,
    invoiceC: c.invoiceId,
  });
  parent = await parentOf([a.studentId, b.studentId], "parent-ab@example.in");
  otherParent = await parentOf([c.studentId], "parent-c@example.in");
}, 180_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("Phase 49: online fee payment", () => {
  it("the amount comes from the invoice on the server; a reload reuses the order; only the child's own parent may pay", async () => {
    const started = await startOnlinePayment(handle.db, parent, gateway, {
      studentId: ids.studentA!,
      invoiceId: ids.invoiceA!,
    });
    expect(started.amountPaise).toBe(100000);
    expect(gateway.orders.get(started.orderId)?.amountPaise).toBe(100000);
    const again = await startOnlinePayment(handle.db, parent, gateway, {
      studentId: ids.studentA!,
      invoiceId: ids.invoiceA!,
    });
    expect(again.orderId).toBe(started.orderId);
    ids.orderA = started.orderId;

    for (const input of [
      { studentId: ids.studentA!, invoiceId: ids.invoiceA! },
      { studentId: ids.studentC!, invoiceId: ids.invoiceA! },
    ])
      await expect(
        startOnlinePayment(handle.db, otherParent, gateway, input),
      ).rejects.toBeInstanceOf(OnlinePaymentError);
    await expect(
      startOnlinePayment(handle.db, accountant, gateway, {
        studentId: ids.studentA!,
        invoiceId: ids.invoiceA!,
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    // Staff never record "online" themselves.
    await expect(
      recordPayment(handle.db, accountant, {
        feeAccountId: ids.accountA!,
        idempotencyKey: "staff-online-try",
        amount: "1000",
        method: "online",
        reference: "pay_fake",
      }),
    ).rejects.toThrow();
  });

  it("the checkout result is checked and recorded through the normal path: receipt, WhatsApp, allocation, audit", async () => {
    const paid = gateway.pay(ids.orderA!);
    await expect(
      confirmOnlinePayment(handle.db, parent, gateway, {
        ...paid,
        signature: "0".repeat(64),
      }),
    ).rejects.toBeInstanceOf(OnlinePaymentError);
    await expect(
      confirmOnlinePayment(handle.db, otherParent, gateway, paid),
    ).rejects.toBeInstanceOf(OnlinePaymentError);
    const result = await confirmOnlinePayment(handle.db, parent, gateway, paid);
    expect(result.status).toBe("paid");
    const paymentId = (result as { paymentId: string }).paymentId;
    ids.paymentA = paymentId;
    ids.providerPaymentA = paid.paymentId;
    const [payment] = await sql<Record<string, unknown>>(
      "select method, reference, amount_paise::int as amount, collected_by_user_id from payments where id = $1",
      [paymentId],
    );
    expect(payment).toEqual({
      method: "online",
      reference: paid.paymentId,
      amount: 100000,
      collected_by_user_id: parent.userId,
    });
    const [counts] = await sql<Record<string, number>>(
      `select
        (select count(*)::int from receipts where payment_id = $1::uuid) as receipts,
        (select count(*)::int from notification_jobs where resource_id = $1::uuid and event = 'receipt') as jobs,
        (select coalesce(sum(amount_paise), 0)::int from payment_allocations where payment_id = $1::uuid and invoice_id = $2::uuid) as allocated,
        (select count(*)::int from audit_logs where resource_id = $1::text and action = 'payment.recorded_online') as audited`,
      [paymentId, ids.invoiceA],
    );
    expect(counts).toEqual({
      receipts: 1,
      jobs: 1,
      allocated: 100000,
      audited: 1,
    });
    // Confirming again changes nothing.
    const twice = await confirmOnlinePayment(handle.db, parent, gateway, paid);
    expect(twice).toEqual({ status: "paid", paymentId });
    // Fully paid: nothing more to pay.
    await expect(
      startOnlinePayment(handle.db, parent, gateway, {
        studentId: ids.studentA!,
        invoiceId: ids.invoiceA!,
      }),
    ).rejects.toMatchObject({ reason: "not_payable" });
    // A paid intent is final.
    await expect(
      sql(
        "update payment_intents set last_failure_code = 'x' where payment_id = $1",
        [paymentId],
      ),
    ).rejects.toThrow(/final/);
  });

  it("webhooks are verified, applied once, agree with the checkout, and never drop money", async () => {
    const { orderId } = await startOnlinePayment(handle.db, parent, gateway, {
      studentId: ids.studentB!,
      invoiceId: ids.invoiceB!,
    });
    const paid = gateway.pay(orderId);
    const entity = {
      id: paid.paymentId,
      order_id: orderId,
      amount: 100000,
      email: "payer@example.in",
      contact: "+919876543210",
    };
    const forged = gateway.webhook("payment.captured", entity);
    expect(
      await handleGatewayWebhook(
        handle.db,
        owner.tenantId,
        gateway,
        forged.raw,
        "f".repeat(64),
        forged.eventId,
      ),
    ).toEqual({ status: "unauthorized" });
    const first = gateway.webhook("payment.captured", entity, "evt_one");
    expect(
      await handleGatewayWebhook(
        handle.db,
        owner.tenantId,
        gateway,
        first.raw,
        first.signature,
        first.eventId,
      ),
    ).toEqual({ status: "ok", outcome: "applied" });
    expect(
      await handleGatewayWebhook(
        handle.db,
        owner.tenantId,
        gateway,
        first.raw,
        first.signature,
        first.eventId,
      ),
    ).toEqual({ status: "ok", outcome: "duplicate_event" });
    expect(await webhook("order.paid", entity, "evt_two")).toEqual({
      status: "ok",
      outcome: "applied",
    });
    const checkout = await confirmOnlinePayment(
      handle.db,
      parent,
      gateway,
      paid,
    );
    expect(checkout.status).toBe("paid");
    const [one] = await sql<{ n: number }>(
      "select count(*)::int as n from payments where reference = $1",
      [paid.paymentId],
    );
    expect(one!.n).toBe(1);

    // A second payment on an order already paid: recorded as an advance, never dropped.
    const second = gateway.pay(orderId);
    expect(
      await webhook("payment.captured", {
        id: second.paymentId,
        order_id: orderId,
        amount: 100000,
      }),
    ).toEqual({ status: "ok", outcome: "duplicate_payment" });
    const [advance] = await sql<{ id: string; allocated: number }>(
      `select p.id, (select count(*)::int from payment_allocations a where a.payment_id = p.id) as allocated
       from payments p where p.reference = $1`,
      [second.paymentId],
    );
    expect(advance!.allocated).toBe(0);
    ids.advancePayment = advance!.id;
    ids.providerAdvance = second.paymentId;

    // A failed attempt is noted; an order nobody here started is left alone.
    const { orderId: orderC } = await startOnlinePayment(
      handle.db,
      otherParent,
      gateway,
      {
        studentId: ids.studentC!,
        invoiceId: ids.invoiceC!,
      },
    );
    expect(
      await webhook("payment.failed", {
        id: "pay_failed1",
        order_id: orderC,
        error_code: "BAD_REQUEST_ERROR",
      }),
    ).toEqual({ status: "ok", outcome: "failure_noted" });
    expect(
      await webhook("payment.captured", {
        id: "pay_stranger",
        order_id: "order_stranger",
        amount: 500,
      }),
    ).toEqual({ status: "ok", outcome: "unmatched" });
    // Nothing from the body is kept: no email, phone or payload column.
    const columns = (
      await sql<{ column_name: string }>(
        "select column_name from information_schema.columns where table_name = 'gateway_events'",
      )
    ).map((r) => r.column_name);
    for (const c of columns)
      expect(c).not.toMatch(/body|payload|email|contact|phone/);
    await expect(sql("delete from gateway_events")).rejects.toThrow(/history/);
  });

  it("refunds go through the audited path and then the gateway; settlement reconciliation matches the bank", async () => {
    // An online refund of a cash payment is refused.
    const cash = await recordPayment(handle.db, accountant, {
      feeAccountId: ids.accountA!,
      idempotencyKey: "cash-advance-1",
      amount: "50",
      method: "cash",
    });
    await expect(
      requestRefund(handle.db, accountant, {
        paymentId: cash.paymentId,
        amount: "50",
        method: "online",
        reason: "Paid twice",
      }),
    ).rejects.toBeInstanceOf(MoneyOutError);

    const { id: refundId } = await requestRefund(handle.db, accountant, {
      paymentId: ids.advancePayment!,
      amount: "1000",
      method: "online",
      reason: "Paid twice online",
    });
    const [refund] = await sql<{ reference: string }>(
      "select reference from fee_refunds where id = $1",
      [refundId],
    );
    expect(refund!.reference).toBe(ids.providerAdvance);
    // Nothing goes to the gateway before a second person approves.
    expect(await sendGatewayRefunds(handle.db, gateway)).toEqual({
      sent: 0,
      failed: 0,
      retry: 0,
    });
    await expect(
      sql(
        "insert into gateway_refunds (tenant_id, refund_id, provider, provider_payment_id, amount_paise) values ($1, $2, 'mock', $3, 100000)",
        [ids.alpha, refundId, ids.providerAdvance],
      ),
    ).rejects.toThrow(/approved online refund/);
    await decideRefund(handle.db, owner, { refundId, decision: "approve" });
    gateway.failNext("network", true);
    expect(await sendGatewayRefunds(handle.db, gateway)).toEqual({
      sent: 0,
      failed: 0,
      retry: 1,
    });
    expect(await sendGatewayRefunds(handle.db, gateway)).toEqual({
      sent: 1,
      failed: 0,
      retry: 0,
    });
    expect(await sendGatewayRefunds(handle.db, gateway)).toEqual({
      sent: 0,
      failed: 0,
      retry: 0,
    });
    expect(gateway.refunds).toHaveLength(1);
    expect(gateway.refunds[0]).toMatchObject({
      paymentId: ids.providerAdvance,
      amountPaise: 100000,
      receipt: refundId,
    });
    expect(
      await webhook("refund.processed", {
        id: gateway.refunds[0]!.refundId,
        payment_id: ids.providerAdvance,
      }),
    ).toEqual({ status: "ok", outcome: "refund_updated" });
    const activity = await listOnlineActivity(handle.db, owner);
    expect(activity.refunds.map((r) => r.status)).toEqual(["processed"]);

    gateway.settle(ids.providerPaymentA!, TODAY, 1800);
    gateway.settled.push({
      kind: "payment",
      entityId: "pay_elsewhere",
      paymentId: "pay_elsewhere",
      amountPaise: 777,
      feePaise: 0,
      taxPaise: 0,
      settlementId: "setl_x",
      settledOn: TODAY,
    });
    const report = await onlineSettlementReport(
      handle.db,
      owner,
      gateway,
      TODAY.slice(0, 7),
    );
    expect(report.rows).toHaveLength(3);
    const settledRow = report.rows.find(
      (r) => r.providerPaymentId === ids.providerPaymentA,
    );
    expect(settledRow?.settlement).toMatchObject({
      feePaise: 1800,
      settledOn: TODAY,
    });
    expect(report.totals.notSettled).toBe(2);
    expect(report.unknownToUs).toBe(1);
    // The foreign payment's id and its exact amount; "777" alone can also be part of a random id.
    expect(JSON.stringify(report)).not.toMatch(/pay_elsewhere|:777[,}]/);
  });

  it("another institute sees none of it; the wrong role is refused", async () => {
    const beta = await listOnlineActivity(handle.db, ownerBeta);
    expect(beta).toEqual({ intents: [], refunds: [] });
    const betaReport = await onlineSettlementReport(
      handle.db,
      ownerBeta,
      gateway,
      TODAY.slice(0, 7),
    );
    expect(betaReport.rows).toEqual([]);
    await expect(listOnlineActivity(handle.db, teacher)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(
      confirmOnlinePayment(
        handle.db,
        { ...parent, tenantId: ids.beta! },
        gateway,
        {
          orderId: ids.orderA!,
          paymentId: ids.providerPaymentA!,
          signature: "0".repeat(64),
        },
      ),
    ).rejects.toBeInstanceOf(OnlinePaymentError);
  });
});

describe("Phase 94: everything overdue in one payment", () => {
  const monthsAgo = (n: number) => {
    const [y, mo] = TODAY.split("-").map(Number);
    return new Date(Date.UTC(y!, mo! - 1 - n, 1)).toISOString().slice(0, 7);
  };
  /** A child who joined four months ago and owes three past months (and this month, from its second day). */
  async function late(name: string, email: string) {
    const child = await enrol(name);
    // Only to build the past in this throwaway database: a join date never changes otherwise.
    await sql("alter table student_enrollments disable trigger user");
    await sql(
      `update student_enrollments set activated_at = activated_at - interval '4 months'
        where id = (select enrollment_id from fee_accounts where id = $1)`,
      [child.accountId],
    );
    await sql("alter table student_enrollments enable trigger user");
    for (const n of [1, 3, 2])
      await generateFeeInvoice(handle.db, owner, {
        feeAccountId: child.accountId,
        period: monthsAgo(n),
      });
    const guardian = await parentOf([child.studentId], email);
    const overdue = async () =>
      (await getMyChildFees(handle.db, guardian, child.studentId))!
        .enrollments[0]!;
    const before = await overdue();
    return {
      ...child,
      guardian,
      overdue,
      enrollmentId: before.enrollmentId,
      invoices: before.overdueInvoices,
      total: before.overduePaise,
      start: () =>
        startOverduePayment(handle.db, guardian, gateway, {
          studentId: child.studentId,
          enrollmentId: before.enrollmentId,
        }),
    };
  }
  const allocations = (paymentId: string) =>
    sql<{ invoice_id: string; amount: number }>(
      "select invoice_id, amount_paise::int as amount from payment_allocations where payment_id = $1",
      [paymentId],
    );

  it("one order for the server's total, oldest first; one receipt covers every invoice; then nothing is overdue", async () => {
    const c = await late("Student Dev", "parent-d@example.in");
    expect(c.invoices.length).toBeGreaterThanOrEqual(3);
    expect(c.invoices.slice(0, 3).map((i) => i.period)).toEqual(
      [3, 2, 1].map(monthsAgo),
    );
    const started = await c.start();
    expect(started.amountPaise).toBe(c.total);
    expect((await c.start()).orderId).toBe(started.orderId);
    // Paying only the oldest invoice is still its own, separate order.
    const single = await startOnlinePayment(handle.db, c.guardian, gateway, {
      studentId: c.studentId,
      invoiceId: c.invoices[0]!.invoiceId,
    });
    expect(single.orderId).not.toBe(started.orderId);
    expect(single.amountPaise).toBe(100000);

    const paid = gateway.pay(started.orderId);
    const result = await confirmOnlinePayment(
      handle.db,
      c.guardian,
      gateway,
      paid,
    );
    expect(result.status).toBe("paid");
    const { paymentId } = result as { paymentId: string };
    // The webhook for the same payment changes nothing.
    await webhook("payment.captured", {
      id: paid.paymentId,
      order_id: started.orderId,
      amount: c.total,
    });
    const lines = await allocations(paymentId);
    expect(new Set(lines.map((l) => l.invoice_id))).toEqual(
      new Set(c.invoices.map((i) => i.invoiceId)),
    );
    expect(lines.every((l) => l.amount === 100000)).toBe(true);
    expect(
      await sql("select id from receipts where payment_id = $1", [paymentId]),
    ).toHaveLength(1);
    expect((await c.overdue()).overduePaise).toBe(0);
    await expect(c.start()).rejects.toMatchObject({ reason: "not_payable" });
  });

  it("an invoice paid at the counter meanwhile is not paid twice: the rest stays as an advance", async () => {
    const c = await late("Student Esha", "parent-e@example.in");
    const started = await c.start();
    const single = await startOnlinePayment(handle.db, c.guardian, gateway, {
      studentId: c.studentId,
      invoiceId: c.invoices[1]!.invoiceId,
    });
    await confirmOnlinePayment(
      handle.db,
      c.guardian,
      gateway,
      gateway.pay(single.orderId),
    );
    const result = await confirmOnlinePayment(
      handle.db,
      c.guardian,
      gateway,
      gateway.pay(started.orderId),
    );
    const { paymentId } = result as { paymentId: string };
    const lines = await allocations(paymentId);
    expect(lines.map((l) => l.invoice_id)).not.toContain(
      c.invoices[1]!.invoiceId,
    );
    expect(lines.reduce((s, l) => s + l.amount, 0)).toBe(c.total - 100000);
    const [row] = await sql<{ amount: number }>(
      "select amount_paise::int as amount from payments where id = $1",
      [paymentId],
    );
    expect(row!.amount).toBe(c.total);
    expect((await c.overdue()).overduePaise).toBe(0);
  });

  it("another family, and a program that is not the child's, are refused; the list of an order never changes", async () => {
    const c = await late("Student Farhan", "parent-f@example.in");
    for (const [who, input] of [
      [otherParent, { studentId: c.studentId, enrollmentId: c.enrollmentId }],
      [otherParent, { studentId: ids.studentC!, enrollmentId: c.enrollmentId }],
      [c.guardian, { studentId: c.studentId, enrollmentId: "nope" }],
    ] as const)
      await expect(
        startOverduePayment(handle.db, who, gateway, input),
      ).rejects.toMatchObject({ reason: "not_found" });
    const { intentId } = await c.start();
    await expect(
      sql("update payment_intents set also_invoice_ids = '{}' where id = $1", [
        intentId,
      ]),
    ).rejects.toThrow(/keeps what it asked for/);
    await expect(
      sql(
        `insert into payment_intents (tenant_id, invoice_id, also_invoice_ids, fee_account_id, branch_id, student_id, guardian_id,
          created_by_user_id, provider, mode, provider_order_id, amount_paise, expires_at)
        select tenant_id, invoice_id, array[invoice_id], fee_account_id, branch_id, student_id, guardian_id,
          created_by_user_id, provider, mode, 'order_twice', amount_paise, expires_at from payment_intents where id = $1`,
        [intentId],
      ),
    ).rejects.toThrow(/payment_intents_also_valid/);
    const { intents } = await listOnlineActivity(handle.db, owner);
    expect(
      intents.some((i) =>
        i.invoiceNumber.endsWith(` +${c.invoices.length - 1}`),
      ),
    ).toBe(true);
  });
});
