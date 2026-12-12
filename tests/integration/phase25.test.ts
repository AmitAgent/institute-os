import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import { MockWhatsApp } from "@/integrations/whatsapp/mock";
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
  checkReceiptRecipients,
  receiptWhatsAppHandler,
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
  await admin.query(`CREATE DATABASE "${testDbName}"`);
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
      "update notification_jobs set next_run_at = now() where id = $1",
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
    fullName: "Phase25 Parent",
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
    ids.gBadPhone = await guardian(ids.student, { phone: "1234567" });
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
      "update notification_jobs set next_run_at = now() where id = $1",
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
      "update notification_jobs set next_run_at = now() where id = $1",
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
