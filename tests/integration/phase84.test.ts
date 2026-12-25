import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const live = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("@/lib/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/env")>()),
  getEnv: () => live.env,
}));

import { parseEnv } from "@/lib/env";
import { addDays, addMonths, recordRecharge } from "@/modules/maintenance";
import {
  getInstituteDetails,
  saveInstituteDetails,
  type DetailsInput,
} from "@/modules/super-admin/details";
import {
  addHelper,
  allDues,
  cancelHelperPayment,
  changeHelper,
  getHelperPage,
  listLinks,
  payHelper,
  saveHelper,
} from "@/modules/super-admin/helpers";
import { providerToday, SuperInputError } from "@/modules/super-admin/input";
import { InstituteNotFoundError } from "@/modules/super-admin/institutes";
import {
  addSupportRequest,
  countOpenSupport,
  listSupport,
  saveSupportRequest,
} from "@/modules/super-admin/support";
import { addInstitutes, freshDatabase } from "./fresh-db";

/** Phase 84 (ADR-0095): institute details, helpers, support requests and helper payments. */
let w: Awaited<ReturnType<typeof freshDatabase>>;
let ids: string[];
const actor = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "me@provider.example",
  ip: null,
};
const today = providerToday();
const details = (over: Partial<DetailsInput> = {}): DetailsInput => ({
  kind: "customer",
  contactName: "Mr Contact",
  contactPhone: "98765 43210",
  address: "Main road",
  joinedOn: "2026-10-01",
  setupFee: "4,000",
  setupPaidOn: "",
  setupReference: "",
  trainingDoneOn: "",
  notes: "",
  ...over,
});
const helper = (name: string, over = {}) => ({
  name,
  phone: "+91 98765-43211",
  language: "Hindi",
  joiningPercent: "30",
  monthly: "400",
  ...over,
});
const fails = (field?: string) =>
  field
    ? {
        name: "SuperInputError",
        fieldErrors: { [field]: expect.any(String) },
      }
    : { name: "SuperInputError" };

beforeAll(async () => {
  w = await freshDatabase("p84");
  live.env = parseEnv({ DATABASE_URL: w.url, APP_ENV: "test" });
  ids = await addInstitutes(w.sql, ["sunrise", "other"]);
}, 120_000);
afterAll(() => w?.drop());

describe("institute details (84)", () => {
  it("saves and changes the provider's record of an institute that exists", async () => {
    await saveInstituteDetails(actor, "sunrise", details());
    expect(await getInstituteDetails("sunrise")).toMatchObject({
      kind: "customer",
      contactPhone: "919876543210",
      setupFeePaise: 400_000,
      setupPaidOn: null,
      notes: null,
    });
    await expect(
      saveInstituteDetails(actor, "nobody", details()),
    ).rejects.toBeInstanceOf(InstituteNotFoundError);
    expect(await getInstituteDetails("other")).toMatchObject({
      kind: "customer",
      setupFeePaise: null,
    });
  });

  it("keeps the rules of the one-time fee, in the form and in the database", async () => {
    const tomorrow = addDays(today, 1);
    for (const [bad, field] of [
      [{ setupFee: "2999" }, "setupFee"],
      [{ setupFee: "5000.01" }, "setupFee"],
      [{ kind: "demo" }, "setupFee"],
      [{ kind: "friend" as never }, "kind"],
      [{ setupPaidOn: today }, "setupReference"],
      [{ setupReference: "UTR1" }, "setupPaidOn"],
      [{ setupPaidOn: tomorrow, setupReference: "UTR1" }, "setupPaidOn"],
      [{ contactPhone: "12" }, "contactPhone"],
      [{ joinedOn: "2026-02-30" }, "joinedOn"],
    ] as [Partial<DetailsInput>, string][])
      await expect(
        saveInstituteDetails(actor, "sunrise", details(bad)),
      ).rejects.toMatchObject(fails(field));
    for (const set of [
      "setup_fee_paise = 299999",
      "kind = 'own'",
      "setup_paid_on = '2026-10-01'",
    ])
      await expect(
        w.sql(`update provider_institutes set ${set} where slug = 'sunrise'`),
      ).rejects.toThrow(/provider_institutes_fee_valid/);
    await saveInstituteDetails(
      actor,
      "other",
      details({ kind: "demo", setupFee: "" }),
    );
  });
});

describe("helpers (84)", () => {
  let first: number;
  let second: number;

  it("get a short number; wrong values are refused", async () => {
    first = await addHelper(actor, helper("First"));
    second = await addHelper(actor, helper("Family", { monthly: "500" }));
    expect(second).toBe(first + 1);
    for (const [bad, field] of [
      [{ name: " " }, "name"],
      [{ phone: "abc" }, "phone"],
      [{ joiningPercent: "101" }, "joiningPercent"],
      [{ monthly: "2001" }, "monthly"],
      [{ monthly: "-1" }, "monthly"],
    ] as const)
      await expect(addHelper(actor, helper("Bad", bad))).rejects.toMatchObject(
        fails(field),
      );
  });

  it("one current helper per institute, and the earlier ones are kept", async () => {
    const link = (number: number | "", from: string, slug = "sunrise") =>
      changeHelper(actor, slug, { helper: String(number), from });
    const start = addMonths(today, -4);
    await link(first, start);
    await expect(link(first, today)).rejects.toMatchObject(fails("helper"));
    await expect(link(second, addDays(start, -1))).rejects.toMatchObject(
      fails("from"),
    );
    await expect(link(second, addDays(today, 1))).rejects.toMatchObject(
      fails("from"),
    );
    await expect(link(999, today)).rejects.toThrow(/not found/);
    await expect(link(first, today, "nobody")).rejects.toBeInstanceOf(
      InstituteNotFoundError,
    );
    // Two changes at the same moment: one after the other, never two current helpers.
    await Promise.allSettled([link(second, today), link("", today)]);
    const [n] = await w.sql<{ n: number }>(
      "select count(*)::int as n from provider_helper_links where institute_slug = 'sunrise' and until_on is null",
    );
    expect(n!.n).toBeLessThanOrEqual(1);
    // Back to the first helper for the tests below.
    await link(first, today);
    expect((await listLinks("sunrise"))[0]).toMatchObject({
      untilOn: null,
      helper: { number: first },
    });
  });

  it("nothing is due before the institute's money; the joining amount comes in two halves", async () => {
    expect((await allDues()).dues).toEqual([]);
    const paid = {
      setupPaidOn: addMonths(today, -4),
      setupReference: "UTR100",
    };
    await saveInstituteDetails(actor, "sunrise", details(paid));
    expect((await allDues()).dues).toMatchObject([
      { kind: "joining_fee", amountPaise: 60_000 },
    ]);
    await saveInstituteDetails(
      actor,
      "sunrise",
      details({ ...paid, trainingDoneOn: today }),
    );
    expect((await allDues()).dues.map((d) => d.kind)).toEqual([
      "joining_fee",
      "joining_training",
    ]);
  });

  const pay = (over = {}) =>
    payHelper(actor, {
      helper: first,
      slug: "sunrise",
      kind: "joining_fee",
      periodStart: "",
      amountPaise: 60_000,
      paidOn: today,
      reference: "UTR200",
      ...over,
    });

  it("pays each amount once, exactly as worked out, and a mistake can be cancelled", async () => {
    for (const bad of [
      { amountPaise: 60_001 },
      { helper: second },
      { slug: "other" },
      { kind: "monthly" },
      { reference: " " },
      { paidOn: addDays(today, 1) },
    ])
      await expect(pay(bad)).rejects.toBeInstanceOf(SuperInputError);
    // A double click.
    const both = await Promise.allSettled([pay(), pay()]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const [payment] = (await getHelperPage(first)).payments;
    await cancelHelperPayment(actor, {
      helper: first,
      paymentId: payment!.id,
      note: "Wrong person",
    });
    await expect(
      cancelHelperPayment(actor, {
        helper: first,
        paymentId: payment!.id,
        note: "Again",
      }),
    ).rejects.toBeInstanceOf(SuperInputError);
    await pay({ reference: "UTR201" });
    const page = await getHelperPage(first);
    expect(page.payments).toHaveLength(2);
    expect(page.work.paidPaise).toBe(60_000);
    expect(page.dues.map((d) => d.kind)).toEqual(["joining_training"]);
    for (const change of [
      "delete from provider_helper_payments",
      "update provider_helper_payments set amount_paise = 1",
      "update provider_helper_payments set cancel_note = null",
    ])
      await expect(w.sql(change)).rejects.toThrow(/helper payments are kept/);
  });

  it("monthly: for finished months the institute paid for, not for free ones", async () => {
    const recharge = (kind: "paid" | "free", index: number) =>
      recordRecharge(w.handle.db, {
        tenantId: ids[index]!,
        months: 3,
        kind,
        note: "test",
        ...(kind === "paid" ? { paidOn: today, reference: "UTR300" } : {}),
      });
    await recharge("paid", 0);
    await recharge("free", 1);
    await changeHelper(actor, "other", {
      helper: String(second),
      from: addMonths(today, -1),
    });
    const monthly = async (on: string) =>
      (await allDues(on)).dues.filter((d) => d.kind === "monthly");
    expect(await monthly(today)).toEqual([]);
    const later = await monthly(addMonths(today, 2));
    expect(later).toHaveLength(2);
    expect(later[0]).toMatchObject({
      instituteSlug: "sunrise",
      periodStart: today,
      amountPaise: 40_000,
    });
  });

  it("a helper who left has no institutes and can get none; amounts are reviewed after three months", async () => {
    await w.sql(
      "update provider_helpers set rates_reviewed_on = $1 where number = $2",
      [addMonths(today, -3), first],
    );
    expect((await getHelperPage(first)).reviewDue).toBe(true);
    const save = (leftOn: string, reviewed: boolean) =>
      saveHelper(actor, first, { ...helper("First"), leftOn, reviewed });
    await save("", true);
    expect((await getHelperPage(first)).reviewDue).toBe(false);
    await save(today, false);
    expect((await listLinks("sunrise"))[0]!.untilOn).toBe(addDays(today, 1));
    await expect(
      changeHelper(actor, "other", { helper: String(first), from: today }),
    ).rejects.toMatchObject(fails("helper"));
    // Another helper can take over on the same day.
    await changeHelper(actor, "sunrise", {
      helper: String(second),
      from: today,
    });
    expect((await listLinks("sunrise"))[0]!.helper.number).toBe(second);
  });

  it("support requests: who helped, how long, and the helper's work in three months", async () => {
    const request = {
      helper: String(second),
      technical: false,
      status: "open" as const,
      minutes: "30",
      km: "12",
    };
    await addSupportRequest(actor, "sunrise", {
      ...request,
      openedOn: today,
      problem: "Printer does not print receipts",
    });
    await addSupportRequest(actor, "sunrise", {
      ...request,
      openedOn: addMonths(today, -5),
      problem: "Old",
      status: "done",
    });
    expect(await countOpenSupport("sunrise")).toBe(1);
    const [open] = await listSupport();
    await saveSupportRequest(actor, open!.id, {
      ...request,
      status: "done",
      minutes: "90",
    });
    expect(await countOpenSupport("sunrise")).toBe(0);
    expect((await getHelperPage(second)).work).toMatchObject({
      minutes: 90,
      km: 12,
    });
    await expect(
      saveSupportRequest(actor, open!.id, { ...request, minutes: "1.5" }),
    ).rejects.toMatchObject(fails("minutes"));
    await expect(
      saveSupportRequest(actor, "x", request),
    ).rejects.toBeInstanceOf(SuperInputError);
    await expect(
      addSupportRequest(actor, "nobody", {
        ...request,
        openedOn: today,
        problem: "x",
      }),
    ).rejects.toBeInstanceOf(InstituteNotFoundError);
  });

  it("every change is in the provider's log, without phone numbers, notes or problems", async () => {
    const log = await w.sql<{ action: string; details: unknown }>(
      "select action, details from provider_audit_logs",
    );
    expect(new Set(log.map((l) => l.action))).toEqual(
      new Set([
        "details.save",
        "helper.add",
        "helper.save",
        "helper.change",
        "helper.pay",
        "helper.payment_cancel",
        "support.add",
        "support.save",
      ]),
    );
    const text = JSON.stringify(log);
    for (const secret of ["9876543", "Mr Contact", "Printer"])
      expect(text).not.toContain(secret);
    // The institute's own log says nothing about any of it.
    const theirs = await w.sql<{ action: string }>(
      "select distinct action from audit_logs",
    );
    expect(theirs).toEqual([{ action: "maintenance.recharged" }]);
  });
});
