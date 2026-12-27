import {
  allocatePaymentOldestFirst,
  cancelFeeInvoice,
  createConcessionType,
  createExpenseCategory,
  createFeeHead,
  createFeeStructure,
  decideRefund,
  generateFeeInvoice,
  recordAdjustment,
  recordExpense,
  recordPayment,
  requestRefund,
  reversePayment,
} from "@/modules/finance";
import {
  changeFeeStructure,
  decideApproval,
  listApprovals,
  proposeConcession,
  saveApprovalPolicy,
} from "@/modules/tasks-approvals";
import { getStorage } from "@/integrations/storage";
import { DEMO_TODAY } from "./env";
import {
  at,
  between,
  chance,
  db,
  eachLimit,
  handle,
  key,
  loadWorld,
  pick,
  q,
  reseed,
  rnd,
} from "./lib";
import { CLASSES } from "./plan";

const log = (t: string) =>
  console.log(`[fees] ${(performance.now() / 1000).toFixed(0)}s ${t}`);
const MONTHS = ["2026-04", "2026-05", "2026-06", "2026-07", "2026-08"];
const tuition = (k: number) =>
  k < 3 ? 900 : k < 8 ? 1200 : k < 11 ? 1500 : 1800;

async function main() {
  await at("2026-04-01", "09:00");
  const w = await loadWorld();
  const { owner, accountant } = w.ctx;
  const [year] = await q<{ id: string }>(
    "select id from academic_years where tenant_id=$1",
    [w.tenantId],
  );
  const head = async (name: string) =>
    (await createFeeHead(db, owner, { name })).id;
  const heads = {
    tuition: await head("Tuition fee"),
    annual: await head("Annual charges"),
    exam: await head("Examination fee"),
    activity: await head("Computer and activity fee"),
  };
  const structures: Record<string, string> = {};
  const add = (
    h: string,
    name: string,
    rupees: number,
    kind: "one_time" | "recurring",
    months: number | undefined,
    dueDay: number,
    classId?: string,
  ) =>
    createFeeStructure(db, owner, {
      feeHeadId: h,
      branchProgramId: w.pairId,
      academicYearId: year!.id,
      classId,
      name,
      amount: String(rupees),
      scheduleKind: kind,
      intervalMonths: months,
      dueDay,
    } as never);
  for (const [i, c] of w.classes.entries())
    structures[c.name] = (
      await add(
        heads.tuition,
        `Tuition fee, ${c.name}`,
        tuition(i),
        "recurring",
        1,
        10,
        c.classId,
      )
    ).id;
  await add(
    heads.annual,
    "Annual charges 2026-27",
    1500,
    "one_time",
    undefined,
    10,
  );
  await add(
    heads.exam,
    "Examination fee, half-yearly",
    300,
    "recurring",
    6,
    10,
  );
  await add(
    heads.activity,
    "Computer and activity fee, quarterly",
    250,
    "recurring",
    3,
    10,
  );

  // Concessions: siblings, merit, staff child, hardship. The first ones are granted before April is billed.
  const type = async (name: string, category: string) =>
    (await createConcessionType(db, owner, { name, category } as never)).id;
  const types = {
    sibling: await type("Sibling discount", "sibling"),
    merit: await type("Merit scholarship", "merit"),
    staff: await type("Staff child", "staff_child"),
    hardship: await type("Hardship help", "hardship"),
  };
  reseed(31);
  const seen = new Set<string>();
  const siblings = w.pupils.filter((p) =>
    seen.has(p.guardianId) ? true : (seen.add(p.guardianId), false),
  );
  await eachLimit(siblings, 6, async (p) => {
    await proposeConcession(db, owner, {
      feeAccountId: p.feeAccountId,
      typeId: types.sibling,
      feeHeadId: heads.tuition,
      basis: "percent",
      percent: "10",
      fromMonth: "2026-04",
      reason: "Second child of the same family",
    } as never);
  });
  for (let i = 0; i < 14; i++)
    await proposeConcession(db, owner, {
      feeAccountId: w.pupils[600 + i * 47]!.feeAccountId,
      typeId: types.merit,
      feeHeadId: heads.tuition,
      basis: "percent",
      percent: "25",
      fromMonth: "2026-04",
      reason: "Topper of last year",
    } as never);
  log(`heads, 16 structures, ${siblings.length + 14} concessions`);

  // How families pay. on time / a bit late / part payments / behind since a while / never paid.
  const kind = new Map(
    w.pupils.map((p) => {
      const r = rnd();
      return [
        p.feeAccountId,
        r < 0.62
          ? "prompt"
          : r < 0.82
            ? "late"
            : r < 0.91
              ? "partial"
              : r < 0.97
                ? "behind"
                : "never",
      ];
    }),
  );
  const pay = async (
    p: { feeAccountId: string },
    paise: number,
    day: string,
    note = "",
  ) => {
    const method = pick(["cash", "cash", "upi", "upi", "upi", "bank_transfer"]);
    const r = await recordPayment(db, accountant, {
      feeAccountId: p.feeAccountId,
      idempotencyKey: key(),
      amount: String(paise / 100),
      method,
      receivedOn: day,
      note,
      reference:
        method === "cash"
          ? undefined
          : `${method === "upi" ? "UPI" : "NEFT"}${between(100000000, 999999999)}`,
    });
    await allocatePaymentOldestFirst(db, accountant, {
      paymentId: r.paymentId,
      idempotencyKey: key(),
    });
    return r.paymentId;
  };
  const owed = new Map<string, number>();
  for (const m of MONTHS) {
    await at(`${m}-01`, "11:00");
    await eachLimit(w.pupils, 8, async (p) => {
      await generateFeeInvoice(db, accountant, {
        feeAccountId: p.feeAccountId,
        period: m,
      });
    });
    for (const r of await q<{ a: string; t: string }>(
      `select i.fee_account_id a, sum(t.amount_paise)::text t from fee_invoices i join fee_invoice_items t on t.invoice_id=i.id where i.tenant_id=$1 and i.period_month=$2 group by 1`,
      [w.tenantId, `${m}-01`],
    ))
      owed.set(r.a, (owed.get(r.a) ?? 0) + Number(r.t));
    const last = m === "2026-08" ? 22 : 28;
    // Group each account's payment by day so the receipts run in date order.
    const plan = new Map<
      number,
      { p: (typeof w.pupils)[number]; paise: number }[]
    >();
    for (const p of w.pupils) {
      const due = owed.get(p.feeAccountId) ?? 0;
      const k = kind.get(p.feeAccountId)!;
      let day = 0,
        paise = 0;
      if (k === "prompt") {
        day = between(2, 10);
        paise = due;
      } else if (k === "late") {
        if (m !== "2026-08" || chance(0.35)) {
          day = between(12, last);
          paise = due;
        }
      } else if (k === "partial") {
        if (chance(0.85)) {
          day = between(5, last);
          paise = Math.floor((due * (0.4 + rnd() * 0.3)) / 10000) * 10000;
        }
      } else if (k === "behind") {
        if (m === "2026-04" || m === "2026-05") {
          day = between(8, 26);
          paise = due;
        }
      }
      if (paise <= 0 || day === 0) continue;
      owed.set(p.feeAccountId, due - paise);
      plan.set(day, [...(plan.get(day) ?? []), { p, paise }]);
    }
    for (const day of [...plan.keys()].sort((a, b) => a - b)) {
      const d = `${m}-${String(day).padStart(2, "0")}`;
      await at(d, "11:30");
      await eachLimit(plan.get(day)!, 8, async (x) => {
        await pay(x.p, x.paise, d);
      });
    }
    log(`${m}: billed and collected`);
  }

  // The awkward cases every office has.
  const prompt = w.pupils.filter((p) => kind.get(p.feeAccountId) === "prompt");
  await at("2026-08-18", "12:00");
  for (const p of prompt.slice(0, 4))
    await pay(p, 360000, "2026-08-18", "Advance for the next two months");
  const over = await pay(
    prompt[5]!,
    200000,
    "2026-08-18",
    "Paid twice by mistake",
  );
  const over2 = await pay(
    prompt[6]!,
    150000,
    "2026-08-18",
    "Paid twice by mistake",
  );
  const r1 = await requestRefund(db, accountant, {
    paymentId: over,
    amount: "2000",
    method: "cash",
    reason: "Parent paid the same fee twice",
  } as never);
  await decideRefund(db, owner, {
    refundId: r1.id,
    decision: "approve",
    note: "Checked with the bank entry",
  });
  await requestRefund(db, accountant, {
    paymentId: over2,
    amount: "1500",
    method: "upi",
    reference: "UPI558812201",
    reason: "Double payment by UPI",
  } as never);
  const bounced = await pay(prompt[7]!, 120000, "2026-08-18");
  await reversePayment(db, accountant, {
    paymentId: bounced,
    reason: "Cheque returned unpaid by the bank",
  });
  const open = await q<{ id: string }>(
    `select i.id from fee_invoices i where i.tenant_id=$1 and i.period_month='2026-08-01'
    and not exists (select 1 from payment_allocations a where a.invoice_id=i.id) order by i.invoice_number limit 3`,
    [w.tenantId],
  );
  await recordAdjustment(db, owner, {
    invoiceId: open[0]!.id,
    kind: "correction",
    amount: "200",
    reason: "Activity fee charged by mistake",
  } as never);
  await recordAdjustment(db, owner, {
    invoiceId: open[1]!.id,
    kind: "write_off",
    amount: "300",
    reason: "Family hardship, approved by the owner",
  } as never);
  await cancelFeeInvoice(db, accountant, {
    invoiceId: open[2]!.id,
    reason: "Billed twice in error, to be billed again",
  });

  // Approvals: a policy, one decided, some waiting for the owner.
  await saveApprovalPolicy(db, owner, {
    action: "fee_structure.update",
    active: true,
    allowSelfApproval: false,
  });
  await saveApprovalPolicy(db, owner, {
    action: "fee_concession",
    active: true,
    allowSelfApproval: false,
  });
  for (const [i, r] of [
    "Father lost his job in July",
    "Single mother, two children here",
    "Won the district maths olympiad",
  ].entries())
    await proposeConcession(db, accountant, {
      feeAccountId: prompt[20 + i]!.feeAccountId,
      typeId: i === 2 ? types.merit : types.hardship,
      feeHeadId: heads.tuition,
      basis: "percent",
      percent: i === 2 ? "25" : "50",
      fromMonth: "2026-09",
      reason: r,
    } as never);
  const waiting = await listApprovals(db, owner, { status: "pending" });
  await decideApproval(
    db,
    owner,
    waiting[0]!.id,
    "approve",
    "Approved for this session",
  );
  await changeFeeStructure(db, accountant, structures["Class 9"]!, {
    name: "Tuition fee, Class 9",
    amount: "1900",
    scheduleKind: "recurring",
    intervalMonths: 1,
    dueDay: 10,
    reason: "Extra science practicals from October",
  } as never).catch((e: Error) => console.log("fee change:", e.message));

  // Money out.
  const cats: Record<string, string> = {};
  for (const c of [
    "Salaries",
    "Electricity",
    "Water and cleaning",
    "Stationery and printing",
    "Repairs",
    "Transport and fuel",
    "Events and sports",
  ])
    cats[c] = (await createExpenseCategory(db, owner, c)).id;
  const spend = (
    c: string,
    rupees: number,
    day: string,
    payee: string,
    method = "bank_transfer",
  ) =>
    recordExpense(db, getStorage(), accountant, {
      idempotencyKey: key(),
      branchId: w.branchId,
      categoryId: cats[c]!,
      amount: String(rupees),
      method,
      reference:
        method === "cash" ? undefined : `TXN${between(100000, 999999)}`,
      paidOn: day,
      paidBy: "Rajiv Bansal",
      payee,
    } as never);
  for (const m of MONTHS) {
    const n = MONTHS.indexOf(m);
    await at(`${m}-22`, "16:00");
    await spend("Salaries", 482000, `${m}-05`, "Staff salaries, 19 people");
    await spend("Electricity", 18500 + n * 2600, `${m}-12`, "DHBVN");
    await spend(
      "Water and cleaning",
      7200,
      `${m}-08`,
      "Cleaning supplies",
      "cash",
    );
    await spend(
      "Stationery and printing",
      between(3500, 14000),
      `${m}-15`,
      "Gupta Stationers",
      "upi",
    );
    await spend(
      "Transport and fuel",
      between(16000, 24000),
      `${m}-20`,
      "Hansi Filling Station",
      "upi",
    );
    if (n % 2)
      await spend(
        "Repairs",
        between(4000, 15000),
        `${m}-18`,
        "Local contractor",
        "cash",
      );
  }
  await at(DEMO_TODAY, "09:30");
  await spend(
    "Events and sports",
    8600,
    "2026-08-14",
    "Independence Day function",
    "cash",
  );
  await eachLimit(prompt.slice(30, 42), 1, async (p) => {
    await pay(p, 120000, DEMO_TODAY, "September fee in advance");
  });
  log("refunds, reversals, approvals, expenses");
  void CLASSES;
  await handle.pool.end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
