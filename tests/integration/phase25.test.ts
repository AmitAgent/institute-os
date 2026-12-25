import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import { MockEmail } from "@/integrations/email/mock";
import { MockWhatsApp } from "@/integrations/whatsapp/mock";
import {
  createFeeHead,
  createFeeStructure,
} from "@/modules/finance/configuration";
import { generateFeeInvoice } from "@/modules/finance/invoices";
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
import { saveGuardianNotificationPreferences } from "@/modules/communications/preferences";
import { recordPayment } from "@/modules/finance";
import { resolveAccess } from "@/modules/identity-access/access";
import { bootstrapOwnerUnchecked } from "@/modules/identity-access/membership-store";
import type { AccessContext } from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  applyStatusUpdates,
  checkRecipients,
  checkReceiptRecipients,
  getNotificationSettings,
  listOptOuts,
  recordOptOut,
  saveNotificationSettings,
  withdrawOptOut,
  listPaymentDeliveries,
  messageUsage,
  listDeliveryHistory,
  listFailedJobs,
  queueDueReminders,
  receiptHandler,
  receiptWhatsAppHandler,
  reminderHandler,
  resendReceipt,
  setRemindersApproved,
} from "@/modules/notifications";
import {
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import {
  claimJobs,
  enqueueJob,
  finishJob,
  runJobs,
  type ClaimedJob,
  type JobHandlers,
} from "@/jobs/runner";
import { templateClause } from "./template-db";

/**
 * Phase 25 acceptance tests on a real, throwaway PostgreSQL database: jobs and runner (25A.1), provider, templates
 * and deliveries (25A.2), receipt hook and consent gate (25B.1), webhook, resend and usage (25B.2).
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_p25_${process.pid}_${Date.now()}`;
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
const ids = {} as Record<string, string>;

async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
) {
  const { rows } = await handle.pool.query(text, params);
  return rows as T[];
}
async function makeTenant(slug: string): Promise<string> {
  const [row] = await sql<{ id: string }>(
    "insert into tenants (slug, name) values ($1, $2) returning id",
    [slug, `Institute ${slug}`],
  );
  await sql("insert into tenant_settings (tenant_id) values ($1)", [row!.id]);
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
  handle = createDb(testUrl, { max: 8 });
  ids.alpha = await makeTenant("alpha");
  ids.beta = await makeTenant("beta");
}, 180_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

// ---------------------------------------------------------------- 25A.1

const job = (tenantId = ids.alpha!, key = randomUUID()) =>
  enqueueJob(handle.db, {
    tenantId,
    event: "receipt",
    channel: "whatsapp",
    resourceType: "payment",
    resourceId: randomUUID(),
    idempotencyKey: key,
  });
const row = async (id: string) =>
  (
    await sql<{
      status: string;
      attempts: number;
      last_error_code: string | null;
      due_in: number;
    }>(
      "select status, attempts, last_error_code, round(extract(epoch from next_run_at - now()) / 60)::int as due_in from notification_jobs where id = $1",
      [id],
    )
  )[0]!;
const handlers = (h: JobHandlers[keyof JobHandlers]): JobHandlers => ({
  "receipt.whatsapp": h,
});

describe("job table and runner (25A.1)", () => {
  // Each test starts with no runnable jobs left over from the last one.
  beforeEach(async () => {
    await sql(
      "update notification_jobs set status = 'cancelled', locked_at = null, locked_by = null, finished_at = now() where status in ('queued', 'running')",
    );
  });

  it("creates one job per institute, event, channel and key", async () => {
    const key = randomUUID();
    const a = await job(ids.alpha, key);
    const again = await job(ids.alpha, key);
    const other = await job(ids.beta, key);
    expect(a.created).toBe(true);
    expect(again).toEqual({ id: a.id, created: false });
    expect(other.created).toBe(true);
    expect(other.id).not.toBe(a.id);
  });

  it("never lets two runners claim one job", async () => {
    const made = await Promise.all(Array.from({ length: 12 }, () => job()));
    const [one, two, three] = await Promise.all([
      claimJobs(handle.db, "w1", 12),
      claimJobs(handle.db, "w2", 12),
      claimJobs(handle.db, "w3", 12),
    ]);
    const all = [...one!, ...two!, ...three!].map((j) => j.id);
    expect(new Set(all).size).toBe(all.length);
    expect(all.sort()).toEqual(made.map((m) => m.id).sort());
  });

  it("retries with backoff and fails after the last attempt", async () => {
    const { id } = await job();
    await sql("update notification_jobs set max_attempts = 2 where id = $1", [
      id,
    ]);
    let summary = await runJobs(
      handle.db,
      handlers(async () => ({ kind: "retry", code: "provider_down" })),
    );
    expect(summary).toMatchObject({ claimed: 1, retried: 1 });
    expect(await row(id)).toMatchObject({
      status: "queued",
      attempts: 1,
      last_error_code: "provider_down",
      due_in: 1,
    });
    // Not due yet: nothing runs.
    expect(
      (
        await runJobs(
          handle.db,
          handlers(async () => ({ kind: "done" })),
        )
      ).claimed,
    ).toBe(0);
    await sql(
      "update notification_jobs set next_run_at = now() - interval '1 second' where id = $1",
      [id],
    );
    summary = await runJobs(
      handle.db,
      handlers(async () => ({ kind: "retry", code: "provider_down" })),
    );
    expect(summary).toMatchObject({ claimed: 1, failed: 1 });
    expect(await row(id)).toMatchObject({ status: "failed", attempts: 2 });
    await expect(
      sql("update notification_jobs set status = 'queued' where id = $1", [id]),
    ).rejects.toMatchObject({
      constraint: "notification_jobs_finished_frozen",
    });
    await expect(
      sql("delete from notification_jobs where id = $1", [id]),
    ).rejects.toMatchObject({
      constraint: "notification_jobs_never_deleted",
    });
  });

  it("survives a crashed runner and still runs once", async () => {
    const { id } = await job();
    const [taken] = await claimJobs(handle.db, "crashed", 5);
    expect(taken!.id).toBe(id);
    // Within the lease nobody else takes it.
    expect(await claimJobs(handle.db, "other", 5)).toEqual([]);
    await sql(
      "update notification_jobs set locked_at = now() - interval '11 minutes' where id = $1",
      [id],
    );
    let runs = 0;
    const summary = await runJobs(
      handle.db,
      handlers(async () => {
        runs += 1;
        return { kind: "done" };
      }),
    );
    expect(summary.succeeded).toBe(1);
    expect(runs).toBe(1);
    expect(await row(id)).toMatchObject({ status: "succeeded", attempts: 2 });
    // The crashed runner coming back cannot overwrite the result.
    expect(
      await finishJob(handle.db, taken as ClaimedJob, "crashed", {
        kind: "retry",
        code: "late",
      }),
    ).toBe(false);
    expect((await row(id)).status).toBe("succeeded");
  });

  it("defers without spending an attempt, and handles throwing or missing handlers", async () => {
    const deferred = await job();
    const until = new Date(Date.now() + 60 * 60 * 1000);
    await runJobs(
      handle.db,
      handlers(async () => ({ kind: "defer", until })),
    );
    expect(await row(deferred.id)).toMatchObject({
      status: "queued",
      attempts: 0,
      due_in: 60,
    });
    await sql(
      "update notification_jobs set status = 'cancelled', finished_at = now() where id = $1",
      [deferred.id],
    );

    const thrown = await job();
    await runJobs(
      handle.db,
      handlers(async () => {
        throw new Error("+91 98765 43210 must never be logged");
      }),
    );
    expect(await row(thrown.id)).toMatchObject({
      status: "queued",
      attempts: 1,
      last_error_code: "handler_error",
    });
    await sql(
      "update notification_jobs set status = 'cancelled', finished_at = now() where id = $1",
      [thrown.id],
    );

    const orphan = await job();
    await runJobs(handle.db, {});
    expect(await row(orphan.id)).toMatchObject({
      status: "failed",
      last_error_code: "no_handler",
    });
  });

  it("stays within its time budget and hands back the rest", async () => {
    await Promise.all([job(), job(), job()]);
    let t = 0;
    const summary = await runJobs(
      handle.db,
      handlers(async () => {
        t += 15_000;
        return { kind: "done" };
      }),
      { budgetMs: 20_000, clock: () => t },
    );
    expect(summary).toMatchObject({ claimed: 3, succeeded: 2, released: 1 });
    const queued = await sql<{ attempts: number }>(
      "select attempts from notification_jobs where status = 'queued'",
    );
    expect(queued).toEqual([{ attempts: 0 }]);
  });

  it("gives each handler its own job's institute", async () => {
    await job(ids.alpha);
    await job(ids.beta);
    const seen: string[] = [];
    await runJobs(
      handle.db,
      handlers(async (_db, j) => {
        seen.push(j.tenantId);
        return { kind: "done" };
      }),
    );
    expect(seen.sort()).toEqual([ids.alpha, ids.beta].sort());
  });
});

// ---------------------------------------------------------------- 25A.2

describe("templates and delivery states (25A.2)", () => {
  let jobId: string;
  let guardianId: string;
  const delivery = async (status = "pending", forJob?: string) =>
    (
      await sql<{ id: string }>(
        `insert into notification_deliveries (tenant_id, job_id, event, channel, guardian_id, resource_type, resource_id, status, failed_at)
         values ($1, $2, 'receipt', 'whatsapp', $3, 'payment', $4, $5, case when $5 = 'failed' then now() end) returning id`,
        [
          ids.alpha,
          forJob ?? (await job()).id,
          guardianId,
          randomUUID(),
          status,
        ],
      )
    )[0]!.id;
  const move = (id: string, status: string, extra = "") =>
    sql(
      `update notification_deliveries set status = $2${status === "failed" ? ", failed_at = now()" : ""}${extra} where id = $1`,
      [id, status],
    );

  beforeAll(async () => {
    jobId = (await job()).id;
    guardianId = (
      await sql<{ id: string }>(
        "insert into guardians (tenant_id, full_name, phone) values ($1, 'Phase25 Guardian', '98765 43210') returning id",
        [ids.alpha],
      )
    )[0]!.id;
  });

  it("moves a delivery forward only, and keeps it", async () => {
    const id = await delivery();
    for (const status of ["queued", "sent", "sent", "delivered", "read"])
      await move(id, status);
    for (const back of ["delivered", "sent", "failed", "read"])
      await expect(move(id, back), back).rejects.toMatchObject({
        constraint: "notification_deliveries_transition_invalid",
      });
    const failed = await delivery();
    await move(failed, "retry_scheduled");
    await move(failed, "queued");
    await move(failed, "failed");
    await expect(move(failed, "queued")).rejects.toMatchObject({
      constraint: "notification_deliveries_transition_invalid",
    });
    await expect(delivery("sent")).rejects.toMatchObject({
      constraint: "notification_deliveries_transition_invalid",
    });
    await expect(
      sql("delete from notification_deliveries where id = $1", [id]),
    ).rejects.toMatchObject({
      constraint: "notification_deliveries_never_deleted",
    });
  });

  it("allows one delivery per job and guardian, and a provider id once", async () => {
    await delivery("pending", jobId);
    await expect(delivery("pending", jobId)).rejects.toMatchObject({
      constraint: "notification_deliveries_job_guardian_key",
    });
    const other = (await job()).id;
    const [a] = await sql<{ id: string }>(
      `insert into notification_deliveries (tenant_id, job_id, event, channel, guardian_id, resource_type, resource_id)
       values ($1, $2, 'receipt', 'whatsapp', $3, 'payment', $4) returning id`,
      [ids.alpha, other, guardianId, randomUUID()],
    );
    await move(a!.id, "queued", ", provider_message_id = 'wamid.1'");
    await expect(
      move(a!.id, "sent", ", provider_message_id = 'wamid.2'"),
    ).rejects.toMatchObject({
      constraint: "notification_deliveries_identity_frozen",
    });
    // Another institute's guardian cannot be attached to this institute's job.
    const [beta] = await sql<{ id: string }>(
      "insert into guardians (tenant_id, full_name, phone) values ($1, 'Beta Guardian', '98765 43211') returning id",
      [ids.beta],
    );
    await expect(
      sql(
        `insert into notification_deliveries (tenant_id, job_id, event, channel, guardian_id, resource_type, resource_id)
         values ($1, $2, 'receipt', 'whatsapp', $3, 'payment', $4)`,
        [ids.alpha, other, beta!.id, randomUUID()],
      ),
    ).rejects.toMatchObject({
      constraint: "notification_deliveries_guardian_fk",
    });
  });

  it("holds one checked template name per institute, event, channel and language", async () => {
    await sql(
      "insert into message_templates (tenant_id, event, channel, provider_template) values ($1, 'receipt', 'whatsapp', 'fee_receipt_v1')",
      [ids.alpha],
    );
    await expect(
      sql(
        "insert into message_templates (tenant_id, event, channel, provider_template) values ($1, 'receipt', 'whatsapp', 'fee_receipt_v2')",
        [ids.alpha],
      ),
    ).rejects.toMatchObject({ constraint: "message_templates_event_key" });
    await expect(
      sql(
        "insert into message_templates (tenant_id, event, channel, provider_template) values ($1, 'receipt', 'whatsapp', 'Fee Receipt!')",
        [ids.beta],
      ),
    ).rejects.toMatchObject({ constraint: "message_templates_name_valid" });
  });
});

// ---------------------------------------------------------------- 25B.1

let owner: AccessContext;
const mock = new MockWhatsApp();
const NOON_IST = new Date("2026-12-10T06:30:00Z");
const LATE_IST = new Date("2026-12-10T17:00:00Z"); // 22:30 in India
const run = (at = NOON_IST) =>
  runJobs(handle.db, {
    "receipt.whatsapp": receiptWhatsAppHandler(mock, () => at),
  });

let guardianCount = 0;
async function guardian(
  studentId: string,
  opts: {
    verified?: boolean;
    consent?: boolean;
    fees?: boolean;
    whatsapp?: boolean;
    phone?: string;
  } = {},
) {
  const o = {
    verified: true,
    consent: true,
    fees: true,
    whatsapp: true,
    phone: "98765 43210",
    ...opts,
  };
  const { id: guardianId } = await createGuardian(handle.db, owner, {
    fullName: `Phase25 Parent ${++guardianCount}`,
    phone: o.phone,
  });
  const { id: linkId } = await linkGuardian(handle.db, owner, {
    studentId,
    guardianId,
    details: {
      relationshipType: "mother",
      isPrimaryContact: false,
      mayReceiveMessages: o.consent,
      permittedAccess: o.fees ? ["fees"] : ["notices"],
    },
  });
  if (o.verified) await verifyLink(handle.db, owner, linkId, "in_person");
  await saveGuardianNotificationPreferences(
    handle.db,
    { tenantId: ids.alpha!, guardianId, actorUserId: owner.userId },
    {
      whatsappOptIn: o.whatsapp,
      smsOptIn: false,
      emailOptIn: false,
      noticesEnabled: true,
      attendanceEnabled: true,
      feesEnabled: true,
      quietHoursStart: "21:00",
      quietHoursEnd: "07:00",
    },
  );
  return guardianId;
}

/** Leaves no other runnable job, then records a payment; returns its id and its job. */
async function pay(amount = "1500") {
  await sql(
    "update notification_jobs set status = 'cancelled', locked_at = null, locked_by = null, finished_at = now() where status in ('queued', 'running')",
  );
  const { paymentId } = await recordPayment(handle.db, owner, {
    feeAccountId: ids.account!,
    idempotencyKey: randomUUID(),
    amount,
    method: "cash",
  });
  const [j] = await sql<{ id: string }>(
    "select id from notification_jobs where resource_id = $1 and event = 'receipt' and channel = 'whatsapp'",
    [paymentId],
  );
  return { paymentId, jobId: j?.id };
}
const snapshot = async (paymentId: string) =>
  sql(
    "select to_jsonb(p) as p, to_jsonb(r) as r from payments p join receipts r on r.payment_id = p.id where p.id = $1",
    [paymentId],
  );
const deliveries = (jobId: string) =>
  sql<{
    guardian_id: string;
    status: string;
    error_code: string | null;
    provider_message_id: string | null;
  }>(
    "select guardian_id, status, error_code, provider_message_id from notification_deliveries where job_id = $1 order by status",
    [jobId],
  );

describe("receipt hook and consent gate (25B.1)", () => {
  beforeAll(async () => {
    await ensureRoleTemplates(handle.db, ids.alpha!);
    const [u] = await sql<{ id: string }>(
      "insert into users (name, email) values ('owner', 'p25-owner@example.in') returning id",
    );
    await bootstrapOwnerUnchecked(
      handle.db,
      { tenantId: ids.alpha!, userId: u!.id },
      { userId: null, source: "script" },
    );
    const access = await resolveAccess(handle.db, {
      userId: u!.id,
      tenantId: ids.alpha!,
    });
    if (!access.ok) throw new Error(access.reason);
    owner = access.context;
    const branch = (
      await createBranch(handle.db, owner, { code: "main", name: "Main" })
    ).id;
    const program = (
      await createProgram(handle.db, owner, {
        code: "coaching",
        name: "Coaching",
        academicModel: "coaching",
      })
    ).id;
    const pair = (
      await offerProgramAtBranch(handle.db, owner, {
        branchId: branch,
        programId: program,
      })
    ).id;
    const { id } = await createApplication(handle.db, owner, {
      applicantName: "Phase25 Child",
      dateOfBirth: "2012-04-01",
      guardianName: "Phase25 Guardian",
      guardianPhone: "90000 12345",
    });
    await confirmNewStudent(handle.db, owner, id);
    await selectBranchProgram(handle.db, owner, id, pair);
    await submitApplication(handle.db, owner, id);
    await approveApplication(handle.db, owner, id);
    const { enrollmentId } = await activateApplication(handle.db, owner, id);
    const [account] = await sql<{ id: string; student_id: string }>(
      "select a.id, e.student_id from fee_accounts a join student_enrollments e on e.id = a.enrollment_id where a.enrollment_id = $1",
      [enrollmentId],
    );
    ids.account = account!.id;
    ids.student = account!.student_id;
    ids.gOk = await guardian(ids.student);
    ids.gWhatsappOff = await guardian(ids.student, { whatsapp: false });
    ids.gUnverified = await guardian(ids.student, { verified: false });
    ids.gNoConsent = await guardian(ids.student, { consent: false });
    ids.gNoFees = await guardian(ids.student, { fees: false });
    ids.gBadPhone = await guardian(ids.student, { phone: "58765 43210" });
    await sql(
      "insert into message_templates (tenant_id, event, channel, provider_template) values ($1, 'receipt', 'whatsapp', 'fee_receipt_v1') on conflict do nothing",
      [ids.alpha],
    );
  }, 120_000);

  it("queues exactly one job with the payment, keyed by it", async () => {
    const { paymentId, jobId } = await pay();
    expect(jobId).toBeDefined();
    const again = await enqueueJob(handle.db, {
      tenantId: ids.alpha!,
      event: "receipt",
      channel: "whatsapp",
      resourceType: "payment",
      resourceId: paymentId,
      idempotencyKey: `payment:${paymentId}`,
    });
    expect(again).toEqual({ id: jobId, created: false });
  });

  it("sends only to verified, consenting guardians who opted in, and never changes the payment", async () => {
    const checks = await checkReceiptRecipients(
      handle.db,
      ids.alpha!,
      ids.student!,
      NOON_IST,
    );
    const reason = (g: string) =>
      checks.find((c) => c.guardianId === ids[g])!.reason;
    expect(
      [
        "gOk",
        "gWhatsappOff",
        "gUnverified",
        "gNoConsent",
        "gNoFees",
        "gBadPhone",
      ].map(reason),
    ).toEqual([
      "ok",
      "whatsapp_off",
      "unverified",
      "no_consent",
      "no_fee_access",
      "ok",
    ]);

    mock.reset();
    const { paymentId, jobId } = await pay("1500");
    const before = await snapshot(paymentId);
    expect(await run()).toMatchObject({ claimed: 1, succeeded: 1 });
    expect(mock.sent).toHaveLength(1);
    expect(mock.sent[0]!.to).toBe("919876543210");
    expect(mock.sent[0]!.template).toBe("fee_receipt_v1");
    expect(mock.sent[0]!.parameters.slice(0, 3)).toEqual([
      "Phase25 Child",
      (before[0] as { r: { receipt_number: string } }).r.receipt_number,
      "₹1,500.00",
    ]);
    const rows = await deliveries(jobId!);
    expect(
      rows.map((r) => [
        r.guardian_id === ids.gOk ? "ok" : "bad",
        r.status,
        r.error_code,
      ]),
    ).toEqual([
      ["bad", "failed", "phone_invalid"],
      ["ok", "queued", null],
    ]);
    expect(rows.find((r) => r.status === "queued")!.provider_message_id).toBe(
      mock.sent[0]!.providerMessageId,
    );
    expect(await snapshot(paymentId)).toEqual(before);
    // Nothing about the number or the text is stored.
    const stored = JSON.stringify(
      await sql("select * from notification_deliveries where job_id = $1", [
        jobId,
      ]),
    );
    expect(stored).not.toMatch(/98765|Phase25 Child|1,500/);
  });

  it("a provider crash leaves the payment alone, retries, and never sends twice", async () => {
    mock.reset();
    const { paymentId, jobId } = await pay("700");
    const before = await snapshot(paymentId);
    mock.throwNext();
    expect(await run()).toMatchObject({ retried: 1 });
    expect(
      (await deliveries(jobId!)).find((d) => d.guardian_id === ids.gOk),
    ).toMatchObject({
      status: "retry_scheduled",
      error_code: "provider_crash",
    });
    expect(await snapshot(paymentId)).toEqual(before);
    await sql(
      "update notification_jobs set next_run_at = now() - interval '1 second' where id = $1",
      [jobId],
    );
    expect(await run()).toMatchObject({ succeeded: 1 });
    expect(mock.sent).toHaveLength(1);
    // A second job for the same payment is the same job: nothing more is sent.
    await enqueueJob(handle.db, {
      tenantId: ids.alpha!,
      event: "receipt",
      channel: "whatsapp",
      resourceType: "payment",
      resourceId: paymentId,
      idempotencyKey: `payment:${paymentId}`,
    });
    expect((await run()).claimed).toBe(0);
    expect(mock.sent).toHaveLength(1);
  });

  it("gives up after the last attempt and marks the delivery failed", async () => {
    mock.reset();
    const { jobId } = await pay("300");
    await sql("update notification_jobs set max_attempts = 2 where id = $1", [
      jobId,
    ]);
    mock.failNext("provider_error", true, 2);
    await run();
    await sql(
      "update notification_jobs set next_run_at = now() - interval '1 second' where id = $1",
      [jobId],
    );
    expect(await run()).toMatchObject({ failed: 1 });
    expect(
      (await deliveries(jobId!)).find((d) => d.guardian_id === ids.gOk),
    ).toMatchObject({
      status: "failed",
      error_code: "gave_up",
    });
    expect((await row(jobId!)).status).toBe("failed");
    expect(mock.sent).toHaveLength(0);
  });

  it("defers during quiet hours instead of dropping, and fails visibly without a template", async () => {
    mock.reset();
    const { jobId } = await pay("200");
    expect(await run(LATE_IST)).toMatchObject({ deferred: 1 });
    const [next] = await sql<{ at: string; attempts: number }>(
      "select next_run_at as at, attempts from notification_jobs where id = $1",
      [jobId],
    );
    expect(new Date(next!.at).toISOString()).toBe("2026-12-11T01:30:00.000Z"); // 07:00 in India
    expect(next!.attempts).toBe(0);
    expect(mock.sent).toHaveLength(0);

    await sql(
      "update message_templates set active = false where tenant_id = $1",
      [ids.alpha],
    );
    const second = await pay("100");
    await run();
    expect(
      (await deliveries(second.jobId!)).find((d) => d.guardian_id === ids.gOk),
    ).toMatchObject({
      status: "failed",
      error_code: "template_missing",
    });
    await sql(
      "update message_templates set active = true where tenant_id = $1",
      [ids.alpha],
    );
  });

  it("still records the payment when queuing the message fails", async () => {
    await sql(
      `create function p25_block() returns trigger as $$ begin raise exception 'blocked'; end; $$ language plpgsql`,
    );
    await sql(
      "create trigger p25_block before insert on notification_jobs for each row execute function p25_block()",
    );
    try {
      const { paymentId, jobId } = await pay("50");
      expect(jobId).toBeUndefined();
      expect(await snapshot(paymentId)).toHaveLength(1);
    } finally {
      await sql("drop trigger p25_block on notification_jobs");
      await sql("drop function p25_block()");
    }
  });

  it("never reads another institute's payment", async () => {
    const { paymentId } = await pay("25");
    await sql(
      "update notification_jobs set status = 'cancelled', finished_at = now() where status = 'queued'",
    );
    const { id } = await enqueueJob(handle.db, {
      tenantId: ids.beta!,
      event: "receipt",
      channel: "whatsapp",
      resourceType: "payment",
      resourceId: paymentId,
      idempotencyKey: "cross-tenant",
    });
    mock.reset();
    await run();
    expect(await row(id)).toMatchObject({
      status: "failed",
      last_error_code: "payment_missing",
    });
    expect(mock.sent).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- 25B.2

describe("webhook states, resend and usage (25B.2)", () => {
  /** Sends one receipt through the mock and returns the guardian's delivery and its provider id. */
  async function sentReceipt(amount: string) {
    mock.reset();
    const { paymentId, jobId } = await pay(amount);
    await run();
    const [d] = await sql<{ id: string; provider_message_id: string }>(
      "select id, provider_message_id from notification_deliveries where job_id = $1 and guardian_id = $2",
      [jobId, ids.gOk],
    );
    return { paymentId, jobId: jobId!, delivery: d! };
  }
  const state = async (id: string) =>
    (
      await sql<{ status: string; error_code: string | null }>(
        "select status, error_code from notification_deliveries where id = $1",
        [id],
      )
    )[0]!;
  const at = (s: number) => new Date(Date.UTC(2026, 11, 10, 7, 0, s));

  it("moves forward only: late or repeated updates are ignored, unknown ids touch nothing", async () => {
    const { delivery } = await sentReceipt("110");
    const pid = delivery.provider_message_id;
    expect(
      await applyStatusUpdates(handle.db, owner.tenantId, [
        { providerMessageId: pid, status: "read", at: at(3) },
        { providerMessageId: pid, status: "sent", at: at(1) },
        { providerMessageId: pid, status: "delivered", at: at(2) },
      ]),
    ).toEqual({ applied: 3, ignored: 0 });
    expect(await state(delivery.id)).toMatchObject({ status: "read" });
    // Replays and backward moves after read do nothing.
    expect(
      await applyStatusUpdates(handle.db, owner.tenantId, [
        { providerMessageId: pid, status: "delivered", at: at(4) },
        { providerMessageId: pid, status: "failed", at: at(5) },
        { providerMessageId: "wamid.unknown", status: "read", at: at(6) },
      ]),
    ).toEqual({ applied: 0, ignored: 3 });
    expect(await state(delivery.id)).toMatchObject({
      status: "read",
      error_code: null,
    });
    // The database refuses a backward move even if code tried one.
    await expect(
      sql("update notification_deliveries set status = 'sent' where id = $1", [
        delivery.id,
      ]),
    ).rejects.toThrow(/cannot go from read to sent/);
  });

  it("a provider failure after hand-off is recorded on the delivery only", async () => {
    const { paymentId, delivery } = await sentReceipt("120");
    const before = await snapshot(paymentId);
    await applyStatusUpdates(handle.db, owner.tenantId, [
      {
        providerMessageId: delivery.provider_message_id,
        status: "failed",
        at: at(1),
        errorCode: "provider_131026",
      },
    ]);
    expect(await state(delivery.id)).toEqual({
      status: "failed",
      error_code: "provider_131026",
    });
    expect(await snapshot(paymentId)).toEqual(before);
    const list = await listPaymentDeliveries(handle.db, owner, paymentId);
    expect(list.map((d) => [d.guardianName, d.status])).toContainEqual([
      expect.stringMatching(/^Phase25 Parent \d+$/),
      "failed",
    ]);
    expect(JSON.stringify(list)).not.toMatch(/98765/);
  });

  it("resend needs messages.resend, queues a fresh audited job, and refuses while one waits", async () => {
    const { paymentId, delivery } = await sentReceipt("130");
    const noResend: AccessContext = {
      ...owner,
      permissions: new Set(
        [...owner.permissions].filter((p) => p !== "messages.resend"),
      ),
    };
    await expect(
      resendReceipt(handle.db, noResend, paymentId),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });

    mock.reset();
    const { jobId } = await resendReceipt(handle.db, owner, paymentId);
    await expect(
      resendReceipt(handle.db, owner, paymentId),
    ).rejects.toMatchObject({ reason: "already_queued" });
    const [audit] = await sql<{ n: number }>(
      "select count(*)::int as n from audit_logs where action = 'receipt.resend_queued' and resource_id = $1",
      [paymentId],
    );
    expect(audit!.n).toBe(1);
    await run();
    expect(mock.sent).toHaveLength(1);
    const list = await listPaymentDeliveries(handle.db, owner, paymentId);
    expect(list.filter((d) => d.resend)).toHaveLength(2); // gOk sent, gBadPhone failed
    expect((await row(jobId)).status).toBe("succeeded");
    expect(await state(delivery.id)).toMatchObject({ status: "queued" });

    await expect(
      resendReceipt(handle.db, owner, randomUUID()),
    ).rejects.toMatchObject({ reason: "not_found" });
    await expect(
      resendReceipt(handle.db, { ...owner, tenantId: ids.beta! }, paymentId),
    ).rejects.toMatchObject({ reason: "not_found" });
    expect(
      await listPaymentDeliveries(
        handle.db,
        { ...owner, tenantId: ids.beta! },
        paymentId,
      ),
    ).toEqual([]);
  });

  it("counts this month's messages for the owner only", async () => {
    const usage = await messageUsage(handle.db, owner, "Asia/Kolkata");
    const [expected] = await sql<{ n: number }>(
      "select count(*)::int as n from notification_deliveries where tenant_id = $1 and sent_at >= date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'",
      [ids.alpha],
    );
    expect(usage.handedToProvider).toBe(expected!.n);
    expect(usage.handedToProvider).toBeGreaterThan(0);
    expect(usage.month).toMatch(/^\d{4}-\d{2}-01$/);
    const nextYear = await messageUsage(
      handle.db,
      owner,
      "Asia/Kolkata",
      new Date(Date.now() + 400 * 86_400_000),
    );
    expect(nextYear.handedToProvider).toBe(0);
    expect(
      (
        await messageUsage(
          handle.db,
          { ...owner, tenantId: ids.beta! },
          "Asia/Kolkata",
        )
      ).handedToProvider,
    ).toBe(0);
    await expect(
      messageUsage(
        handle.db,
        { ...owner, permissions: new Set(["fees.read"]) },
        "Asia/Kolkata",
      ),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
  });
});

// ---------------------------------------------------------------- 26A
// Phase 26A reuses this file's institute, student, guardians and payment helpers.

describe("notification centre: settings, opt-outs, resolver (26A)", () => {
  const reasonFor = async (g: string, at = NOON_IST) =>
    (
      await checkReceiptRecipients(handle.db, ids.alpha!, ids.student!, at)
    ).find((c) => c.guardianId === ids[g])!.reason;
  const allOn = {
    receipt: { whatsapp: true, email: false },
    notice: { whatsapp: true, email: false },
    absence: { whatsapp: false, email: false },
    absence_corrected: { whatsapp: false, email: false },
    reminder: { whatsapp: false, email: false },
    result: { whatsapp: true, email: false },
    result_corrected: { whatsapp: true, email: false },
    class_cover: { whatsapp: false, email: false },
    learning_note: { whatsapp: true, email: false },
    parent_update: { whatsapp: true, email: false },
  };

  it("an opt-out blocks every channel at once, and withdrawing it restores the guardian's choices", async () => {
    const { id } = await recordOptOut(handle.db, owner, {
      guardianId: ids.gOk!,
      channel: "all",
      reason: "Asked at the desk",
    });
    expect(await reasonFor("gOk")).toBe("opted_out");
    for (const channel of ["whatsapp", "email"] as const)
      for (const event of ["receipt", "notice", "absence", "reminder"] as const)
        expect(
          (
            await checkRecipients(handle.db, {
              tenantId: ids.alpha!,
              studentId: ids.student!,
              event,
              channel,
              at: NOON_IST,
            })
          ).find((c) => c.guardianId === ids.gOk)!.reason,
        ).toBe("opted_out");

    mock.reset();
    await pay("60");
    await run();
    expect(mock.sent).toHaveLength(0);

    await expect(
      recordOptOut(handle.db, owner, {
        guardianId: ids.gOk!,
        channel: "all",
        reason: "",
      }),
    ).rejects.toMatchObject({ reason: "already" });

    await withdrawOptOut(handle.db, owner, id);
    expect(await reasonFor("gOk")).toBe("ok");
    await expect(withdrawOptOut(handle.db, owner, id)).rejects.toMatchObject({
      reason: "withdrawn",
    });
    const [audit] = await sql<{ n: number }>(
      "select count(*)::int as n from audit_logs where action like 'notification_opt_out.%' and resource_id = $1",
      [ids.gOk],
    );
    expect(audit!.n).toBe(2);
  });

  it("opt-outs are never deleted or rewritten, only withdrawn once", async () => {
    const { id } = await recordOptOut(handle.db, owner, {
      guardianId: ids.gNoFees!,
      channel: "email",
      reason: "",
    });
    await expect(
      sql("delete from notification_opt_outs where id = $1", [id]),
    ).rejects.toThrow(/never deleted/);
    await expect(
      sql("update notification_opt_outs set channel = 'all' where id = $1", [
        id,
      ]),
    ).rejects.toThrow(/only be withdrawn/);
    await withdrawOptOut(handle.db, owner, id);
    await expect(
      sql(
        "update notification_opt_outs set withdrawn_at = null, withdrawn_by_user_id = null where id = $1",
        [id],
      ),
    ).rejects.toThrow(/only be withdrawn/);
  });

  it("the institute's switch beats a guardian who opted in, and its quiet hours apply to everyone", async () => {
    // A job queued before the switch went off is skipped at send time; a payment after it queues no WhatsApp job.
    mock.reset();
    const { jobId } = await pay("70");
    await saveNotificationSettings(handle.db, owner, {
      quietHoursStart: "21:00",
      quietHoursEnd: "07:00",
      switches: { ...allOn, receipt: { whatsapp: false, email: false } },
    });
    expect(await reasonFor("gOk")).toBe("institute_off");
    await run();
    expect(mock.sent).toHaveLength(0);
    expect((await row(jobId!)).last_error_code).toBe("no_recipient");
    expect((await pay("75")).jobId).toBeUndefined();

    // On again, with institute quiet hours longer than the guardian's (21:00-07:00): 08:00 is still quiet.
    await saveNotificationSettings(handle.db, owner, {
      quietHoursStart: "20:00",
      quietHoursEnd: "09:00",
      switches: allOn,
    });
    const eightIst = new Date("2026-12-10T02:30:00Z");
    expect(await reasonFor("gOk", eightIst)).toBe("quiet_hours");
    const { jobId: deferred } = await pay("80");
    expect(await run(eightIst)).toMatchObject({ deferred: 1 });
    const [next] = await sql<{ at: string }>(
      "select next_run_at as at from notification_jobs where id = $1",
      [deferred],
    );
    expect(new Date(next!.at).toISOString()).toBe("2026-12-10T03:30:00.000Z"); // 09:00 in India

    const [audit] = await sql<{ v: { switches: string[] } }>(
      "select new_values as v from audit_logs where action = 'notification_settings.saved' order by created_at desc limit 1",
    );
    expect(audit!.v.switches).toEqual(["receipt.whatsapp=on"]);
    await saveNotificationSettings(handle.db, owner, {
      quietHoursStart: "21:00",
      quietHoursEnd: "07:00",
      switches: allOn,
    });
  });

  it("only messages.manage changes settings or opt-outs; readers see their own institute only", async () => {
    const reader: AccessContext = {
      ...owner,
      permissions: new Set(["messages.read"]),
    };
    await expect(
      saveNotificationSettings(handle.db, reader, {
        quietHoursStart: "21:00",
        quietHoursEnd: "07:00",
        switches: allOn,
      }),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    await expect(
      recordOptOut(handle.db, reader, {
        guardianId: ids.gOk!,
        channel: "all",
        reason: "",
      }),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    expect((await listOptOuts(handle.db, reader)).length).toBeGreaterThan(0);
    expect(
      await listOptOuts(handle.db, { ...reader, tenantId: ids.beta! }),
    ).toEqual([]);
    // Another institute's guardian cannot be opted out from here.
    await expect(
      recordOptOut(
        handle.db,
        { ...owner, tenantId: ids.beta! },
        { guardianId: ids.gOk!, channel: "all", reason: "" },
      ),
    ).rejects.toMatchObject({ reason: "not_found" });
    expect(
      (
        await getNotificationSettings(handle.db, {
          ...reader,
          tenantId: ids.beta!,
        })
      ).saved,
    ).toBe(false);
  });

  it("absence messages and fee reminders are off by default", async () => {
    for (const event of ["absence", "reminder"] as const) {
      const checks = await checkRecipients(handle.db, {
        tenantId: ids.alpha!,
        studentId: ids.student!,
        event,
        channel: "whatsapp",
        at: NOON_IST,
      });
      expect(new Set(checks.map((c) => c.reason))).toEqual(
        new Set([
          event === "reminder" ? "reminders_not_approved" : "institute_off",
        ]),
      );
    }
  });
});

// ---------------------------------------------------------------- 26B

describe("email channel, reminders and delivery history (26B)", () => {
  const email = new MockEmail();
  const providers = () => ({ whatsapp: mock, email });
  const runAll = (at = NOON_IST) =>
    runJobs(handle.db, {
      "receipt.whatsapp": receiptHandler(providers(), () => at),
      "receipt.email": receiptHandler(providers(), () => at),
      "reminder.whatsapp": reminderHandler(providers(), () => at),
      "reminder.email": reminderHandler(providers(), () => at),
    });
  const switches = (over: Record<string, Record<string, boolean>> = {}) => ({
    receipt: { whatsapp: true, email: false },
    notice: { whatsapp: true, email: false },
    absence: { whatsapp: false, email: false },
    absence_corrected: { whatsapp: false, email: false },
    reminder: { whatsapp: false, email: false },
    result: { whatsapp: true, email: false },
    result_corrected: { whatsapp: true, email: false },
    class_cover: { whatsapp: false, email: false },
    learning_note: { whatsapp: true, email: false },
    parent_update: { whatsapp: true, email: false },
    ...over,
  });
  const settings = (over: Record<string, Record<string, boolean>> = {}) =>
    saveNotificationSettings(handle.db, owner, {
      quietHoursStart: "21:00",
      quietHoursEnd: "07:00",
      switches: switches(over) as never,
    });

  beforeAll(async () => {
    // gOk signs in to the parent portal as p25-parent@example.in and turns email on.
    const [u] = await sql<{ id: string }>(
      "insert into users (name, email) values ('parent', 'p25-parent@example.in') returning id",
    );
    const [mship] = await sql<{ id: string }>(
      "insert into tenant_memberships (tenant_id, user_id) values ($1, $2) returning id",
      [ids.alpha, u!.id],
    );
    await sql("update guardians set membership_id = $1 where id = $2", [
      mship!.id,
      ids.gOk,
    ]);
    for (const g of [ids.gOk!, ids.gBadPhone!])
      await saveGuardianNotificationPreferences(
        handle.db,
        { tenantId: ids.alpha!, guardianId: g, actorUserId: owner.userId },
        {
          whatsappOptIn: true,
          smsOptIn: false,
          emailOptIn: true,
          noticesEnabled: true,
          attendanceEnabled: true,
          feesEnabled: true,
          quietHoursStart: "21:00",
          quietHoursEnd: "07:00",
        },
      );
  });

  it("email receipts go to the portal email when the institute turns email on; no address is a visible failure", async () => {
    // Off by default: a payment queues WhatsApp only.
    const before = await pay("90");
    const [jobs0] = await sql<{ n: number }>(
      "select count(*)::int as n from notification_jobs where resource_id = $1",
      [before.paymentId],
    );
    expect(jobs0!.n).toBe(1);

    await settings({ receipt: { whatsapp: true, email: true } });
    email.reset();
    mock.reset();
    const { paymentId } = await pay("95");
    const [ej] = await sql<{ id: string }>(
      "select id from notification_jobs where resource_id = $1 and channel = 'email'",
      [paymentId],
    );
    await runAll();
    expect(email.sent).toHaveLength(1);
    expect(email.sent[0]!.to).toBe("p25-parent@example.in");
    expect(email.sent[0]!.subject).toMatch(/^Receipt /);
    expect(email.sent[0]!.text).toContain("₹95.00");
    expect(email.sent[0]!.text).not.toMatch(/98765/);
    const rows = await deliveries(ej!.id);
    expect(
      rows.map((r) => [
        r.guardian_id === ids.gOk ? "ok" : "other",
        r.status,
        r.error_code,
      ]),
    ).toEqual([
      ["other", "failed", "no_email"],
      ["ok", "queued", null],
    ]);
    // The auth mailer is untouched: password reset still has its own interface (authentication tests).
    await settings();
  });

  it("reminders: nothing is queued or sent until approved AND switched on; approval is audited and re-checked at send time", async () => {
    // An overdue invoice for the student.
    const [acct] = await sql<{ branch_program_id: string }>(
      "select branch_program_id from fee_accounts where id = $1",
      [ids.account],
    );
    const { id: head } = await createFeeHead(handle.db, owner, {
      name: "Tuition P26",
    });
    await createFeeStructure(handle.db, owner, {
      feeHeadId: head,
      branchProgramId: acct!.branch_program_id,
      name: "Monthly P26",
      amount: "1000",
      scheduleKind: "recurring",
      intervalMonths: 1,
      dueDay: 5,
    });
    // This month's invoice; the sweep runs "40 days later", when it is overdue.
    const later = new Date(Date.now() + 40 * 86_400_000);
    const generated = await generateFeeInvoice(handle.db, owner, {
      feeAccountId: ids.account!,
    });
    expect(generated.status).toBe("created");

    // Default: off.
    expect(await queueDueReminders(handle.db, ids.alpha!, later)).toBe(0);
    // Switched on but not approved: still nothing.
    await settings({ reminder: { whatsapp: true, email: false } });
    expect(await queueDueReminders(handle.db, ids.alpha!, later)).toBe(0);
    // Approved but switched off: nothing.
    await settings();
    await setRemindersApproved(handle.db, owner, true);
    expect(await queueDueReminders(handle.db, ids.alpha!, later)).toBe(0);

    // Approved and on: one job per overdue invoice, once a week.
    await settings({ reminder: { whatsapp: true, email: false } });
    await sql(
      "update notification_jobs set status = 'cancelled', locked_at = null, locked_by = null, finished_at = now() where status in ('queued', 'running')",
    );
    expect(await queueDueReminders(handle.db, ids.alpha!, later)).toBe(1);
    expect(await queueDueReminders(handle.db, ids.alpha!, later)).toBe(0);
    await sql(
      "insert into message_templates (tenant_id, event, channel, provider_template) values ($1, 'reminder', 'whatsapp', 'fee_reminder_v1')",
      [ids.alpha],
    );

    // Approval withdrawn after queuing: the resolver stops it at send time.
    await setRemindersApproved(handle.db, owner, false);
    mock.reset();
    await runAll();
    expect(mock.sent).toHaveLength(0);

    // Approved again: a fresh week's job sends to the guardian with fee access.
    await setRemindersApproved(handle.db, owner, true);
    const nextWeek = new Date(later.getTime() + 7 * 86_400_000);
    expect(await queueDueReminders(handle.db, ids.alpha!, nextWeek)).toBe(1);
    await runAll();
    expect(mock.sent.map((m) => m.template)).toContain("fee_reminder_v1");
    expect(mock.sent[0]!.parameters[1]).toBe(
      (generated as { invoiceNumber: string }).invoiceNumber,
    );

    const [audit] = await sql<{ n: number }>(
      "select count(*)::int as n from audit_logs where action like 'notification_reminders.%' and tenant_id = $1",
      [ids.alpha],
    );
    expect(audit!.n).toBe(3);
    await setRemindersApproved(handle.db, owner, false);
    await settings();
  });

  it("history shows failures and retries to messages.read only, within the person's branches", async () => {
    const all = await listDeliveryHistory(handle.db, owner);
    expect(all.length).toBeGreaterThan(0);
    const problems = await listDeliveryHistory(handle.db, owner, {
      filter: "problems",
    });
    expect(problems.length).toBeGreaterThan(0);
    expect(
      problems.every((r) => ["failed", "retry_scheduled"].includes(r.status)),
    ).toBe(true);
    expect(problems.map((r) => r.errorCode)).toContain("phone_invalid");
    expect(JSON.stringify(all)).not.toMatch(/98765|@example\.in/);
    expect(
      (await listFailedJobs(handle.db, owner)).map((j) => j.errorCode),
    ).toContain("no_recipient");

    await expect(
      listDeliveryHistory(handle.db, {
        ...owner,
        permissions: new Set(["fees.read"]),
      }),
    ).rejects.toMatchObject({ name: "AccessDeniedError" });
    // Another branch only: sees nothing of this branch's payments.
    expect(
      await listDeliveryHistory(handle.db, {
        ...owner,
        branchScope: { kind: "limited", branchIds: new Set([randomUUID()]) },
      }),
    ).toEqual([]);
    expect(
      await listDeliveryHistory(handle.db, { ...owner, tenantId: ids.beta! }),
    ).toEqual([]);
  });
});
