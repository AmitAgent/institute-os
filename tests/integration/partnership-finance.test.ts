import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const live = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("@/lib/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/env")>()),
  getEnv: () => live.env,
}));

import { parseEnv } from "@/lib/env";
import {
  addDays,
  cancelLatestRecharge,
  recordRecharge,
} from "@/modules/maintenance";
import {
  decideApproval,
  listApprovals,
  proposeDecision,
  proposeDistribution,
  proposeProfitShare,
  proposeReversal,
} from "@/modules/super-admin/approvals";
import {
  getInstituteDetails,
  saveInstituteDetails,
} from "@/modules/super-admin/details";
import {
  getBalances,
  historyFilter,
  listInstituteMoney,
  listTransactions,
  recordMovement,
  recordSetupPayment,
  type Movement,
  type MovementInput,
} from "@/modules/super-admin/finance";
import { providerToday } from "@/modules/super-admin/input";
import { txnNumber } from "@/modules/super-admin/ledger";
import { ledgerGaps, syncLedger } from "@/modules/super-admin/ledger-sync";
import {
  isPartnerEmail,
  linkPartner,
  requirePartner,
  setUpPartners,
  type PartnerActor,
} from "@/modules/super-admin/partners";
import { getReport } from "@/modules/super-admin/reports";
import { addInstitutes, freshDatabase } from "./fresh-db";

/** Phases 85 to 90 (ADR-0097): partners, the double-entry ledger, sync, approvals and reports from the ledger. */
let w: Awaited<ReturnType<typeof freshDatabase>>;
let tenant: string;
let a: PartnerActor;
let b: PartnerActor;
let outsider: { id: string; email: string; ip: null };
const today = providerToday();
const SUPER = { name: "SuperInputError" };
const fails = (field: string) => ({
  ...SUPER,
  fieldErrors: { [field]: expect.any(String) },
});
const movement = (
  type: Movement,
  amount: string,
  over: Partial<MovementInput> = {},
): MovementInput => ({
  type,
  amount,
  paidOn: today,
  method: "upi",
  reference: "UTR1",
  description: "",
  purpose: "Test",
  slug: "",
  key: randomUUID(),
  confirmed: true,
  ...over,
});
const record = (
  actor: PartnerActor,
  type: Movement,
  amount: string,
  over = {},
) => recordMovement(actor, movement(type, amount, over));
const setup = (amount: string, over = {}) => {
  const { type: _t, purpose: _p, ...rest } = movement("expense", amount);
  void [_t, _p];
  return recordSetupPayment(a, { ...rest, slug: "sunrise", ...over });
};
const partner = async (id: string) =>
  (await getBalances()).partners.find((p) => p.id === id)!;
/** The books always add up: assets + expenses = liabilities + equity + income. */
const booksBalance = async () => {
  const [row] = await w.sql<{ left: string }>(
    "select coalesce(sum(case when type in ('asset', 'expense') then balance_paise else -balance_paise end), 0)::text as left from ledger_accounts",
  );
  expect(row!.left).toBe("0");
};

beforeAll(async () => {
  w = await freshDatabase("partners");
  live.env = parseEnv({ DATABASE_URL: w.url, APP_ENV: "test" });
  [tenant] = (await addInstitutes(w.sql, ["sunrise", "other"])) as [string];
  const users = await w.sql<{ id: string; email: string }>(
    "insert into provider_users (email, name) values ('a@example.in', 'A'), ('b@example.in', 'B'), ('c@example.in', 'C') returning id, email",
  );
  const provider = (i: number) => ({ ...users[i]!, ip: null });
  outsider = provider(2);
  const people = [
    { email: "A@example.in", name: "First", sharePercent: 50 },
    { email: "b@example.in", name: "Second", sharePercent: 50 },
  ];
  const db = w.handle.db;
  await expect(
    setUpPartners(db, [people[0]!, { ...people[1]!, sharePercent: 40 }]),
  ).rejects.toMatchObject(SUPER);
  await expect(
    setUpPartners(db, [people[0]!, { ...people[1]!, email: "x@example.in" }]),
  ).rejects.toMatchObject(SUPER);
  await setUpPartners(db, people);
  await expect(setUpPartners(db, people)).rejects.toMatchObject(SUPER);
  a = await requirePartner(provider(0));
  b = await requirePartner(provider(1));
}, 120_000);
afterAll(() => w?.drop());

describe("access (86)", () => {
  it("a provider account that is no partner gets 'not found'", async () => {
    await expect(requirePartner(outsider)).rejects.toMatchObject({
      digest: expect.stringContaining("404"),
    });
    expect(await isPartnerEmail("c@example.in")).toBe(false);
    expect(await isPartnerEmail("a@example.in")).toBe(true);
    // The account goes, the partner and the books stay; a new account can be linked.
    await w.sql(
      "update partners set provider_user_id = null where name = 'Second'",
    );
    await expect(requirePartner(b)).rejects.toBeDefined();
    await linkPartner(w.handle.db, { name: "Second", email: "b@example.in" });
    expect((await requirePartner(b)).partnerId).toBe(b.partnerId);
    await expect(
      w.sql("update partners set share_bps = 6000 where name = 'First'"),
    ).rejects.toThrow(/add up to 10000/);
  });
});

describe("recording money (87)", () => {
  it("checks every field, and cash can never go below zero", async () => {
    for (const [bad, field] of [
      [{ amount: "0" }, "amount"],
      [{ amount: "-5" }, "amount"],
      [{ paidOn: addDays(today, 1) }, "paidOn"],
      [{ purpose: " " }, "purpose"],
      [{ method: "barter" as never }, "method"],
      [{ type: "setup_payment" as never }, "type"],
      [{ confirmed: false }, "confirmed"],
      [{ slug: "sunrise" }, "slug"],
    ] as [Partial<MovementInput>, string][])
      await expect(
        recordMovement(a, movement("investment", "100", bad)),
      ).rejects.toMatchObject(fails(field));
    for (const type of ["withdrawal", "expense", "reimbursement"] as const)
      await expect(record(a, type, "1")).rejects.toMatchObject(SUPER);
    expect((await listTransactions(historyFilter({}))).rows).toEqual([]);
  });

  it("keeps investment, revenue, withdrawal and personal expense apart", async () => {
    await record(a, "investment", "10,000");
    await record(b, "investment", "4,000");
    await record(a, "withdrawal", "1,000");
    await record(a, "expense", "1,500", { purpose: "Server", slug: "sunrise" });
    await record(b, "partner_expense", "500", { purpose: "Travel" });
    await expect(record(a, "reimbursement", "500")).rejects.toMatchObject(
      SUPER,
    );
    await expect(record(b, "reimbursement", "501")).rejects.toMatchObject(
      SUPER,
    );
    await record(b, "reimbursement", "200");
    expect(await getBalances()).toMatchObject({
      revenue: 0,
      expenses: 200_000,
      profit: -200_000,
      cash: 1_130_000,
      partners: [
        {
          invested: 1_000_000,
          withdrawn: 100_000,
          contribution: 900_000,
          owed: 0,
        },
        {
          invested: 400_000,
          withdrawn: 0,
          contribution: 400_000,
          owed: 30_000,
        },
      ],
    });
    await booksBalance();
  });

  it("a form sent twice records once; many at the same moment keep order and numbers", async () => {
    const before = (await getBalances()).cash;
    const same = movement("investment", "1");
    const twice = await Promise.allSettled([
      recordMovement(a, same),
      recordMovement(a, same),
    ]);
    expect(twice.map((r) => r.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        record(i % 2 ? a : b, "investment", "1"),
      ),
    );
    // Only one of these fits into the cash.
    const all = String((before + 1300) / 100);
    const both = await Promise.allSettled([
      record(a, "withdrawal", all),
      record(b, "withdrawal", all),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await getBalances()).cash).toBe(0);
    await record(both[0]!.status === "fulfilled" ? a : b, "investment", all);
    const { rows } = await listTransactions(historyFilter({}));
    expect(rows.map((r) => r.number)).toEqual(
      rows.map((_, i) => rows.length - i),
    );
    for (const [i, r] of rows.slice(0, -1).entries())
      if (r.cashBefore !== null && rows[i + 1]!.cashAfter !== null)
        expect(r.cashBefore).toBe(rows[i + 1]!.cashAfter);
    await booksBalance();
  });

  it("filters the history, and ignores nonsense in the address", async () => {
    const list = async (input: Record<string, unknown>) =>
      (await listTransactions(historyFilter(input))).rows;
    expect((await list({ type: "expense" })).map((r) => r.purpose)).toEqual([
      "Server",
    ]);
    expect(
      new Set((await list({ partner: b.partnerId })).map((r) => r.partner)),
    ).toEqual(new Set(["Second"]));
    expect(await list({ from: addDays(today, 1) })).toEqual([]);
    expect(
      (await list({ type: "'; drop", partner: "x", page: "-1" })).length,
    ).toBe((await list({})).length);
  });

  it("the database itself refuses changes, unbalanced entries and typed balances", async () => {
    for (const change of [
      "update ledger_transactions set amount_paise = 1",
      "delete from ledger_transactions",
      "update ledger_entries set debit_paise = 1",
      "delete from ledger_entries",
      "truncate ledger_entries, ledger_transactions cascade",
      "update ledger_accounts set balance_paise = 1 where code = 'cash'",
      "delete from ledger_accounts",
      "insert into ledger_accounts (code, type, balance_paise) values ('x', 'asset', 5)",
    ])
      await expect(w.sql(change), change).rejects.toThrow(/not allowed/);
    const tx =
      "insert into ledger_transactions (number, type, effective_on, amount_paise, purpose, created_by_name) values (9999, 'expense', current_date, 100, 'x', 'x')";
    await expect(w.sql(tx)).rejects.toThrow(/not balanced/);
    await expect(
      w.sql(
        `with t as (${tx} returning id) insert into ledger_entries (transaction_id, account_id, debit_paise) select t.id, a.id, 100 from t, ledger_accounts a where a.code = 'expense'`,
      ),
    ).rejects.toThrow(/not balanced/);
    // Adding a balanced pair to an old transaction is no way round either.
    await expect(
      w.sql(
        "insert into ledger_entries (transaction_id, account_id, debit_paise, credit_paise) select t.id, a.id, case a.code when 'retained' then 5 else 0 end, case a.code when 'retained' then 0 else 5 end from ledger_transactions t, ledger_accounts a where t.number = 1 and a.code in ('retained', 'revenue:setup')",
      ),
    ).rejects.toThrow(/not balanced/);
    await booksBalance();
  });
});

describe("institutes' money (88)", () => {
  const details = {
    kind: "customer" as const,
    contactName: "",
    contactPhone: "",
    address: "",
    joinedOn: "",
    trainingDoneOn: "",
    notes: "",
  };

  it("takes the one-time fee in parts, never more than agreed", async () => {
    await expect(setup("1,000")).rejects.toMatchObject(SUPER);
    await saveInstituteDetails(a, "sunrise", { ...details, setupFee: "3,000" });
    await setup("1,000");
    await expect(setup("2,000.01")).rejects.toMatchObject(fails("amount"));
    const both = await Promise.allSettled([setup("2,000"), setup("2,000")]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const [row] = (await listInstituteMoney()).filter(
      (i) => i.slug === "sunrise",
    );
    expect(row).toMatchObject({
      setupFeePaise: 300_000,
      setupReceivedPaise: 300_000,
      setupPendingPaise: 0,
    });
    expect(row!.payments).toHaveLength(2);
    // The agreed fee cannot fall below what came in.
    await expect(
      saveInstituteDetails(a, "sunrise", { ...details, setupFee: "" }),
    ).rejects.toMatchObject(fails("setupFee"));
  });

  it("brings in recharges and old records once, and reverses a cancelled recharge", async () => {
    await w.sql(
      "insert into provider_institutes (slug, kind, setup_fee_paise, setup_paid_on, setup_reference) values ('other', 'customer', 400000, $1, 'OLD1')",
      [today],
    );
    await w.sql(
      "insert into provider_costs (paid_on, label, amount_paise) values ($1, 'Old server', 70000)",
      [today],
    );
    const [helper] = await w.sql<{ id: string }>(
      "insert into provider_helpers (name, phone, language, joining_percent, monthly_paise, rates_reviewed_on) values ('Old helper', '919876543211', 'Hindi', 30, 40000, $1) returning id",
      [today],
    );
    await w.sql(
      "insert into provider_helper_payments (helper_id, institute_slug, kind, amount_paise, paid_on, reference) values ($1, 'other', 'joining_fee', 60000, $2, 'OLD2')",
      [helper!.id, today],
    );
    const { recharge } = await recordRecharge(w.handle.db, {
      tenantId: tenant,
      months: 2,
      kind: "paid",
      paidOn: today,
      reference: "UTR9",
    });
    await recordRecharge(w.handle.db, {
      tenantId: tenant,
      months: 1,
      kind: "free",
      note: "Gift",
    });
    const before = await getBalances();
    // Not in the ledger yet: neither a second payment nor a lower fee is possible.
    await expect(setup("1", { slug: "other" })).rejects.toMatchObject(SUPER);
    // Saving other details does not lose the old payment.
    await saveInstituteDetails(a, "other", { ...details, setupFee: "4,000" });
    expect(await getInstituteDetails("other")).toMatchObject({
      setupReference: "OLD1",
    });
    expect((await ledgerGaps()).gaps.map((g) => g.kind).sort()).toEqual([
      "cost",
      "helper_payment",
      "recharge",
      "setup_fee",
    ]);
    // Two runs at the same moment post everything once.
    const runs = await Promise.all([syncLedger(null), syncLedger(a)]);
    expect(runs[0].posted + runs[1].posted).toBe(4);
    expect(await syncLedger(null)).toEqual({
      posted: 0,
      waiting: [],
      unreachable: [],
    });
    const after = await getBalances();
    expect(after.revenue - before.revenue).toBe(400_000 + 400_000);
    expect(after.expenses - before.expenses).toBe(130_000);
    expect(after.cash - before.cash).toBe(670_000);

    const cancel = () =>
      cancelLatestRecharge(w.handle.db, { tenantId: tenant, note: "Wrong" });
    await cancel();
    await cancel();
    expect((await ledgerGaps()).gaps).toMatchObject([
      { kind: "recharge_cancelled" },
    ]);
    expect((await syncLedger(null)).posted).toBe(1);
    expect((await syncLedger(null)).posted).toBe(0);
    expect((await getBalances()).revenue).toBe(
      after.revenue - recharge.amountPaise,
    );
    await booksBalance();
  });

  it("an old cost without cash waits, with the reason", async () => {
    await w.sql(
      "insert into provider_costs (paid_on, label, amount_paise) values ($1, 'Too much', 900000000)",
      [today],
    );
    const { posted, waiting } = await syncLedger(null);
    expect(posted).toBe(0);
    expect(waiting).toMatchObject([
      {
        kind: "cost",
        reason: expect.stringMatching(/does not have this much cash/),
      },
    ]);
    await w.sql("delete from provider_costs where label = 'Too much'");
  });

  it("the monthly report comes from the ledger (89)", async () => {
    const report = await getReport(today.slice(0, 7));
    const b = await getBalances();
    expect(report.total).toMatchObject({
      maintenance: 0,
      setup: 700_000,
      expense: b.expenses,
      result: b.profit,
    });
    expect(report.year[0]!.result).toBe(b.profit);
    expect(report.rows.at(-1)!.slug).toBeNull();
  });
});

describe("what needs both partners (90)", () => {
  const waiting = async () =>
    (await listApprovals()).filter((r) => r.status === "waiting");

  it("nobody can agree to their own request, in the app or in the database", async () => {
    const { number } = await record(a, "expense", "100", { purpose: "Wrong" });
    const ask = () =>
      proposeReversal(a, { number: txnNumber(number), note: "Typed twice" });
    await expect(
      proposeReversal(a, { number: "TXN-999999", note: "x" }),
    ).rejects.toMatchObject(fails("number"));
    const before = await getBalances();
    await ask();
    await expect(ask()).rejects.toMatchObject(SUPER);
    const [r] = await waiting();
    expect(r).toMatchObject({ transaction: txnNumber(number) });
    expect((await getBalances()).cash).toBe(before.cash);
    await expect(decideApproval(a, r!.id, "approved")).rejects.toMatchObject(
      SUPER,
    );
    await expect(decideApproval(b, r!.id, "withdrawn")).rejects.toMatchObject(
      SUPER,
    );
    await expect(
      w.sql(
        "update finance_approvals set status = 'approved', decided_by = requested_by, decided_at = now()",
      ),
    ).rejects.toThrow(/finance_approvals_two_partners/);
    const both = await Promise.allSettled([
      decideApproval(b, r!.id, "approved"),
      decideApproval(b, r!.id, "approved"),
    ]);
    expect(both.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await getBalances()).cash).toBe(before.cash + 10_000);
    await expect(ask()).resolves.toBeUndefined();
    // Reversed already: the yes fails and the request stays open, so it can be taken back.
    const [again] = await waiting();
    await expect(decideApproval(b, again!.id, "approved")).rejects.toThrow(
      /already reversed/,
    );
    await decideApproval(a, again!.id, "withdrawn");
    await expect(
      w.sql("update finance_approvals set note = 'x'"),
    ).rejects.toThrow(/not allowed/);
    const { rows } = await listTransactions(historyFilter({}));
    expect(rows[0]).toMatchObject({ type: "reversal", reverses: number });
    expect(rows.find((x) => x.number === number)).toMatchObject({
      reversedBy: rows[0]!.number,
    });
  });

  it("a recharge is cancelled at the institute, not here", async () => {
    const { rows } = await listTransactions(
      historyFilter({ type: "maintenance_payment" }),
    );
    await expect(
      proposeReversal(a, { number: String(rows[0]!.number), note: "x" }),
    ).rejects.toThrow(/institute's page/);
  });

  it("shares profit half and half, then pays it out", async () => {
    const { unshared, cash } = await getBalances();
    expect(unshared).toBeGreaterThan(0);
    const share = (amount: string) =>
      proposeProfitShare(a, { amount, note: "March" });
    await expect(share(String(unshared / 100 + 1))).rejects.toMatchObject(
      SUPER,
    );
    await share("1,000.01");
    await decideApproval(b, (await waiting())[0]!.id, "approved");
    expect(await getBalances()).toMatchObject({
      cash,
      unshared: unshared - 100_001,
      partners: [{ current: 50_001 }, { current: 50_000 }],
    });
    const pay = (amount: string) =>
      proposeDistribution(b, {
        partner: b.partnerId,
        amount,
        method: "bank",
        reference: "",
        note: "March",
      });
    await expect(pay("500.01")).rejects.toMatchObject(SUPER);
    await pay("500");
    await decideApproval(a, (await waiting())[0]!.id, "approved");
    expect((await getBalances()).cash).toBe(cash - 50_000);
    expect(await partner(b.partnerId)).toMatchObject({ current: 0 });
    await booksBalance();
  });

  it("shares a loss the other way round", async () => {
    const { unshared } = await getBalances();
    await record(a, "partner_expense", String(unshared / 100 + 200), {
      purpose: "Big",
    });
    expect((await getBalances()).unshared).toBe(-20_000);
    const before = await partner(a.partnerId);
    await proposeProfitShare(a, { amount: "", note: "Loss" });
    await decideApproval(b, (await waiting())[0]!.id, "approved");
    expect((await getBalances()).unshared).toBe(0);
    expect((await partner(a.partnerId)).current).toBe(before.current - 10_000);
    await booksBalance();
  });

  it("keeps a decision in words, refused or agreed, and logs without the words", async () => {
    await proposeDecision(a, { note: "New price of 2,500" });
    expect(
      await decideApproval(b, (await waiting())[0]!.id, "refused"),
    ).toBeNull();
    expect((await listApprovals())[0]).toMatchObject({
      status: "refused",
      requestedByName: "First",
      decidedByName: "Second",
    });
    const log = JSON.stringify(
      await w.sql("select action, details from provider_audit_logs"),
    );
    for (const action of [
      "finance.investment",
      "finance.approved",
      "finance.setup_payment",
    ])
      expect(log).toContain(action);
    expect(log).not.toContain("New price");
  });
});
