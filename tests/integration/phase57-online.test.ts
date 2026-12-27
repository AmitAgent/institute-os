import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MockGateway } from "@/integrations/payments/mock";
import { MockWhatsApp } from "@/integrations/whatsapp/mock";
import {
  addDays,
  getMaintenanceStatus,
  rechargeEndsOn,
} from "@/modules/maintenance";
import {
  confirmRechargePayment,
  handleRechargeWebhook,
  reminderStepFor,
  RechargePaymentError,
  sendRechargeReminders,
  startRechargePayment,
} from "@/modules/maintenance/online";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 57.1 later items (ADR-0084): the owner pays the recharge online (the gateway's record decides, once), and
 * the owner gets a WhatsApp reminder 7 days and 1 day before the end.
 */
let w: EducationWorld;
const db = () => w.handle.db;
const gateway = new MockGateway();

const rechargeCount = async () =>
  (
    await w.sql<{ n: number }>(
      "select count(*)::int as n from maintenance_recharges where tenant_id = $1 and status = 'active'",
      [w.ids.alpha],
    )
  )[0]!.n;

beforeAll(async () => {
  w = await educationWorld("p57o");
}, 300_000);
afterAll(async () => {
  await w?.close();
});

describe("Phase 57.1: online recharge payment", () => {
  it("only the owner starts one; the server fixes the amount", async () => {
    await expect(
      startRechargePayment(db(), w.ctx.principal, gateway, { months: 3 }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      startRechargePayment(db(), w.ctx.owner, gateway, { months: 13 }),
    ).rejects.toBeInstanceOf(RechargePaymentError);
    const started = await startRechargePayment(db(), w.ctx.owner, gateway, {
      months: 3,
    });
    expect(started).toMatchObject({
      amountPaise: 600_000,
      months: 3,
      gateway: "mock",
    });
    expect(gateway.orders.get(started.orderId)!.amountPaise).toBe(600_000);
  });

  it("a paid order makes exactly one recharge, from the checkout or the webhook", async () => {
    const before = await rechargeCount();
    const started = await startRechargePayment(db(), w.ctx.owner, gateway, {
      months: 1,
    });
    const paid = gateway.pay(started.orderId);
    // A forged signature is refused.
    await expect(
      confirmRechargePayment(db(), w.ctx.owner, gateway, {
        ...paid,
        signature: "0".repeat(64),
      }),
    ).rejects.toBeInstanceOf(RechargePaymentError);
    const first = await confirmRechargePayment(
      db(),
      w.ctx.owner,
      gateway,
      paid,
    );
    expect(first.status).toBe("paid");
    // Another institute's owner cannot confirm it.
    await expect(
      confirmRechargePayment(db(), w.ctx.ownerBeta, gateway, paid),
    ).rejects.toBeInstanceOf(RechargePaymentError);
    // The webhook for the same payment, twice, changes nothing.
    const hook = gateway.webhook("payment.captured", {
      id: paid.paymentId,
      order_id: paid.orderId,
      amount: 200_000,
    });
    for (let i = 0; i < 2; i++)
      expect(
        await handleRechargeWebhook(
          db(),
          gateway,
          hook.raw,
          hook.signature,
          hook.eventId,
        ),
      ).toEqual({ status: "ok", outcome: "paid" });
    expect(await rechargeCount()).toBe(before + 1);
    const [r] = await w.sql<{
      kind: string;
      reference: string;
      months: number;
    }>(
      "select kind, reference, months from maintenance_recharges where tenant_id = $1 order by created_at desc limit 1",
      [w.ids.alpha],
    );
    expect(r).toEqual({ kind: "paid", reference: paid.paymentId, months: 1 });
    expect(
      (await getMaintenanceStatus(db(), w.ids.alpha!)).validUntil,
    ).not.toBeNull();
  });

  it("the webhook alone is enough; a wrong amount goes to review; a bad signature is refused", async () => {
    const before = await rechargeCount();
    const a = await startRechargePayment(db(), w.ctx.owner, gateway, {
      months: 6,
    });
    const paidA = gateway.pay(a.orderId);
    const hookA = gateway.webhook("order.paid", {
      id: paidA.paymentId,
      order_id: a.orderId,
      amount: 1_200_000,
    });
    expect(
      await handleRechargeWebhook(
        db(),
        gateway,
        hookA.raw,
        hookA.signature,
        hookA.eventId,
      ),
    ).toEqual({ status: "ok", outcome: "paid" });
    expect(await rechargeCount()).toBe(before + 1);

    const b = await startRechargePayment(db(), w.ctx.owner, gateway, {
      months: 12,
    });
    const hookB = gateway.webhook("payment.captured", {
      id: "pay_short1",
      order_id: b.orderId,
      amount: 100,
    });
    expect(
      await handleRechargeWebhook(
        db(),
        gateway,
        hookB.raw,
        hookB.signature,
        hookB.eventId,
      ),
    ).toEqual({ status: "ok", outcome: "review" });
    expect(await rechargeCount()).toBe(before + 1);
    expect(
      await handleRechargeWebhook(
        db(),
        gateway,
        hookB.raw,
        "f".repeat(64),
        hookB.eventId,
      ),
    ).toEqual({ status: "unauthorized" });

    const c = await startRechargePayment(db(), w.ctx.owner, gateway, {
      months: 1,
    });
    const hookC = gateway.webhook("payment.failed", {
      id: "pay_failed1",
      order_id: c.orderId,
      error_code: "BAD_REQUEST_ERROR",
    });
    await handleRechargeWebhook(
      db(),
      gateway,
      hookC.raw,
      hookC.signature,
      hookC.eventId,
    );
    const statuses = await w.sql<{ status: string }>(
      "select status from maintenance_orders where tenant_id = $1 order by created_at",
      [w.ids.alpha],
    );
    expect(statuses.map((s) => s.status)).toEqual([
      "created",
      "paid",
      "paid",
      "review",
      "failed",
    ]);
    // The database also refuses a paid order without its recharge.
    await expect(
      w.sql(
        "update maintenance_orders set status = 'paid' where provider_order_id = $1",
        [c.orderId],
      ),
    ).rejects.toThrow();
  });
});

describe("Phase 57.1: recharge reminder to the owner", () => {
  it("picks the step from the days left", () => {
    expect([10, 8, 7, 5, 2, 1, 0, null].map(reminderStepFor)).toEqual([
      null,
      null,
      7,
      7,
      7,
      1,
      1,
      null,
    ]);
  });

  it("sends once per step, in the daytime, to the number the provider set", async () => {
    const whatsapp = new MockWhatsApp();
    // Beta: a one-month recharge from today, seen with 5 days left, no number yet. The clock moves, not the end date:
    // some dates (30 December) are never the end of a one-month recharge, so "ends 4 days from today" cannot be made.
    const [{ today }] = await w.sql<{ today: string }>(
      "select (now() at time zone 'Asia/Kolkata')::date::text as today",
    );
    const endsOn = rechargeEndsOn(today!, 1);
    const day = addDays(endsOn, -4);
    await w.sql(
      `insert into maintenance_recharges (tenant_id, months, kind, amount_paise, starts_on, ends_on, note)
       values ($1, 1, 'free', 0, $2::date, $3::date, 'test')`,
      [w.ids.beta, today, endsOn],
    );
    const at = (hour: number) => {
      const d = new Date(`${day}T00:00:00+05:30`);
      d.setUTCHours(d.getUTCHours() + hour);
      return d;
    };
    const template = "institute_os_recharge_reminder";
    let scan = await sendRechargeReminders(db(), whatsapp, template, at(10));
    expect(scan.noNumber).toBeGreaterThanOrEqual(1);
    expect(
      whatsapp.sent.filter((m) => m.parameters[0]!.includes("Beta")),
    ).toHaveLength(0);

    await w.sql(
      "insert into maintenance_contacts (tenant_id, whatsapp_number) values ($1, '919876543210')",
      [w.ids.beta],
    );
    // At night nothing goes.
    await sendRechargeReminders(db(), whatsapp, template, at(23));
    expect(whatsapp.sent).toHaveLength(0);
    // A retryable failure is tried again next run.
    whatsapp.failNext("rate_limited", true);
    scan = await sendRechargeReminders(db(), whatsapp, template, at(10));
    expect(scan.failed).toBe(1);
    scan = await sendRechargeReminders(db(), whatsapp, template, at(11));
    expect(scan.sent).toBe(1);
    expect(whatsapp.sent[0]).toMatchObject({
      to: "919876543210",
      template,
      language: "en",
    });
    expect(whatsapp.sent[0]!.parameters[2]).toBe("5");
    await sendRechargeReminders(db(), whatsapp, template, at(12));
    expect(whatsapp.sent).toHaveLength(1);
    const rows = await w.sql<{ days_before: number; status: string }>(
      "select days_before, status from maintenance_reminders where tenant_id = $1",
      [w.ids.beta],
    );
    expect(rows).toEqual([{ days_before: 7, status: "sent" }]);
  });
});
