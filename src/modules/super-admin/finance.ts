import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { getControlDb, schema } from "@/lib/db";
import { LEDGER_TYPES, LEDGER_METHODS, type LedgerType } from "@/lib/db/schema";
import { formatPaise } from "@/modules/finance/money";
import type { DbTransaction } from "@/modules/audit";
import { auditedAction } from "./audit";
import { listInstituteDetails } from "./details";
import {
  optionalText,
  parseInput,
  pastDay,
  requiredText,
  rupeesField,
  SuperInputError,
} from "./input";
import { listInstitutes, withInstitute } from "./institutes";
import {
  lockLedger,
  oldFeeWaiting,
  partnerAccount,
  post,
  setupPayments,
  type Line,
  type Posted,
} from "./ledger";
import { listPartners, type PartnerActor } from "./partners";

/** What the partners record and see (Phases 87 to 89, ADR-0097). */
const lt = schema.ledgerTransactions;
const le = schema.ledgerEntries;
const la = schema.ledgerAccounts;

/** What a partner can record alone. Investments, withdrawals and personal expenses are always their own. */
export const MOVEMENTS = [
  "investment",
  "withdrawal",
  "expense",
  "partner_expense",
  "reimbursement",
] as const satisfies LedgerType[];
export type Movement = (typeof MOVEMENTS)[number];

const common = {
  amount: rupeesField,
  paidOn: pastDay,
  method: z.enum(LEDGER_METHODS, "Choose how it was paid."),
  reference: optionalText(100),
  description: optionalText(1000),
  key: z.uuid(),
  confirmed: z.literal(true, "Check the amount and the day, then tick this."),
};
const movementSchema = z.object({
  ...common,
  type: z.enum(MOVEMENTS, "Choose what happened."),
  purpose: requiredText(200),
  slug: z
    .string()
    .trim()
    .transform((v) => v || null),
});
export type MovementInput = Omit<
  z.input<typeof movementSchema>,
  "confirmed"
> & {
  confirmed: boolean;
};

const cash = "cash";
const linesOf = (type: Movement, partner: string, amount: number): Line[] => {
  const [debit, credit] = {
    investment: [cash, partnerAccount("capital", partner)],
    withdrawal: [partnerAccount("drawings", partner), cash],
    expense: ["expense", cash],
    partner_expense: ["expense", partnerAccount("owed", partner)],
    reimbursement: [partnerAccount("owed", partner), cash],
  }[type] as [string, string];
  return [
    { code: debit, debit: amount },
    { code: credit, credit: amount },
  ];
};

const inLedger = <T>(work: (tx: DbTransaction) => Promise<T>) =>
  getControlDb().transaction(async (tx) => {
    await lockLedger(tx);
    return work(tx);
  });

export async function recordMovement(
  actor: PartnerActor,
  input: MovementInput,
): Promise<Posted> {
  const data = parseInput(movementSchema, input);
  const isExpense = data.type === "expense" || data.type === "partner_expense";
  if (data.slug && !isExpense)
    throw new SuperInputError("Only an expense is for an institute.", {
      slug: "Only an expense is for an institute.",
    });
  if (data.slug) await withInstitute(data.slug, async () => {});
  return auditedAction(
    getControlDb(),
    actor,
    {
      action: `finance.${data.type}`,
      instituteSlug: data.slug,
      details: { amountPaise: data.amount, paidOn: data.paidOn },
    },
    () =>
      inLedger((tx) =>
        post(tx, {
          type: data.type,
          effectiveOn: data.paidOn,
          purpose: data.purpose,
          description: data.description,
          reference: data.reference,
          method: data.method,
          partnerId: data.type === "expense" ? null : actor.partnerId,
          instituteSlug: data.slug,
          idempotencyKey: data.key,
          by: actor,
          lines: linesOf(data.type, actor.partnerId, data.amount),
        }),
      ),
    ({ number }) => ({ transaction: number }),
  );
}

const paymentSchema = z.object({
  ...common,
  slug: z.string().min(1, "Choose an institute."),
});
export type InstitutePaymentInput = Omit<
  z.input<typeof paymentSchema>,
  "confirmed"
> & { confirmed: boolean };

/** A part or all of the one-time fee. Monthly money is recorded as a recharge and comes in by `syncLedger`. */
export async function recordSetupPayment(
  actor: PartnerActor,
  input: InstitutePaymentInput,
): Promise<Posted> {
  const data = parseInput(paymentSchema, input);
  await withInstitute(data.slug, async () => {});
  return auditedAction(
    getControlDb(),
    actor,
    {
      action: "finance.setup_payment",
      instituteSlug: data.slug,
      details: { amountPaise: data.amount, paidOn: data.paidOn },
    },
    () =>
      inLedger(async (tx) => {
        const pi = schema.providerInstitutes;
        const [saved] = await tx
          .select()
          .from(pi)
          .where(eq(pi.slug, data.slug));
        if (!saved?.setupFeePaise)
          throw new SuperInputError(
            "Write the agreed one-time fee in the institute's details first.",
          );
        const received =
          (await setupPayments(tx, data.slug)).get(data.slug) ?? 0;
        if (await oldFeeWaiting(tx, saved))
          throw new SuperInputError(
            "This fee was recorded as paid before. Bring payments in first.",
          );
        const left = saved.setupFeePaise - received;
        if (data.amount > left)
          throw new SuperInputError("This is more than what is left to pay.", {
            amount: `Left to pay: ${formatPaise(left)}.`,
          });
        return post(tx, {
          type: "setup_payment",
          effectiveOn: data.paidOn,
          purpose: "One-time fee",
          description: data.description,
          reference: data.reference,
          method: data.method,
          instituteSlug: data.slug,
          idempotencyKey: data.key,
          by: actor,
          lines: [
            { code: cash, debit: data.amount },
            { code: "revenue:setup", credit: data.amount },
          ],
        });
      }),
    ({ number }) => ({ transaction: number }),
  );
}

export type Balances = {
  revenue: number;
  expenses: number;
  profit: number;
  cash: number;
  /** Profit (or loss, below zero) that is not on the partners' accounts yet. */
  unshared: number;
  partners: {
    id: string;
    name: string;
    shareBps: number;
    invested: number;
    withdrawn: number;
    contribution: number;
    /** Shared profit that is still in the business. */
    current: number;
    balance: number;
    owed: number;
  }[];
};

export async function getBalances(
  db: DbTransaction | ReturnType<typeof getControlDb> = getControlDb(),
): Promise<Balances> {
  const accounts = new Map(
    (await db.select().from(la)).map((a) => [a.code, a.balancePaise]),
  );
  const of = (code: string) => accounts.get(code) ?? 0;
  const revenue = of("revenue:setup") + of("revenue:maintenance");
  const expenses = of("expense");
  const partners = await listPartners(db as ReturnType<typeof getControlDb>);
  return {
    revenue,
    expenses,
    profit: revenue - expenses,
    cash: of(cash),
    unshared: revenue - expenses + of("retained"),
    partners: partners.map(({ id, name, shareBps }) => {
      const invested = of(partnerAccount("capital", id));
      const withdrawn = 0 - of(partnerAccount("drawings", id));
      const current = of(partnerAccount("current", id));
      return {
        id,
        name,
        shareBps,
        invested,
        withdrawn,
        contribution: invested - withdrawn,
        current,
        balance: invested + current - withdrawn,
        owed: of(partnerAccount("owed", id)),
      };
    }),
  };
}

const orNone = <T extends z.ZodType>(s: T) => s.optional().catch(undefined);
const filterSchema = z.object({
  partner: orNone(z.uuid()),
  type: orNone(z.enum(LEDGER_TYPES)),
  from: orNone(z.iso.date()),
  to: orNone(z.iso.date()),
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
});
export type HistoryFilter = z.output<typeof filterSchema>;
/** From the address bar: anything unknown is left out. */
export const historyFilter = (input: Record<string, unknown>): HistoryFilter =>
  filterSchema.parse(input);
export const HISTORY_PAGE = 50;

/** Newest first, with business cash before and after. */
export async function listTransactions(filter: HistoryFilter) {
  const back = alias(lt, "back");
  const old = alias(lt, "old");
  const p = schema.partners;
  const rows = await getControlDb()
    .select({
      id: lt.id,
      number: lt.number,
      type: lt.type,
      effectiveOn: lt.effectiveOn,
      amountPaise: lt.amountPaise,
      partner: p.name,
      instituteSlug: lt.instituteSlug,
      purpose: lt.purpose,
      description: lt.description,
      reference: lt.reference,
      method: lt.method,
      sourceType: lt.sourceType,
      createdByName: lt.createdByName,
      createdAt: lt.createdAt,
      cashBefore: le.balanceBeforePaise,
      cashAfter: le.balanceAfterPaise,
      reversedBy: back.number,
      reverses: old.number,
    })
    .from(lt)
    .leftJoin(p, eq(p.id, lt.partnerId))
    .leftJoin(
      le,
      and(
        eq(le.transactionId, lt.id),
        sql`${le.accountId} = (select id from ledger_accounts where code = 'cash')`,
      ),
    )
    .leftJoin(back, eq(back.reversesId, lt.id))
    .leftJoin(old, eq(old.id, lt.reversesId))
    .where(
      and(
        filter.partner ? eq(lt.partnerId, filter.partner) : undefined,
        filter.type ? eq(lt.type, filter.type) : undefined,
        filter.from ? gte(lt.effectiveOn, filter.from) : undefined,
        filter.to ? lte(lt.effectiveOn, filter.to) : undefined,
      ),
    )
    .orderBy(desc(lt.number))
    .limit(HISTORY_PAGE + 1)
    .offset((filter.page - 1) * HISTORY_PAGE);
  return {
    rows: rows.slice(0, HISTORY_PAGE),
    more: rows.length > HISTORY_PAGE,
  };
}
export type HistoryRow = Awaited<
  ReturnType<typeof listTransactions>
>["rows"][number];

/** What each institute agreed, paid and still has to pay. */
export async function listInstituteMoney() {
  const [institutes, details, received, payments] = await Promise.all([
    listInstitutes(),
    listInstituteDetails(),
    setupPayments(getControlDb()),
    getControlDb()
      .select()
      .from(lt)
      .where(
        and(
          inArray(lt.type, ["setup_payment", "maintenance_payment"]),
          sql`not exists (select 1 from ledger_transactions r where r.reverses_id = "ledger_transactions"."id")`,
        ),
      )
      .orderBy(desc(lt.effectiveOn), desc(lt.number)),
  ]);
  return institutes.map((i) => {
    const d = details.find((x) => x.slug === i.slug);
    const fee = d?.setupFeePaise ?? null;
    const got = received.get(i.slug) ?? 0;
    return {
      slug: i.slug,
      name: i.reachable ? i.name : i.slug,
      kind: d?.kind ?? "customer",
      setupFeePaise: fee,
      setupReceivedPaise: got,
      setupPendingPaise: Math.max((fee ?? 0) - got, 0),
      validUntil: i.reachable ? i.maintenance.validUntil : null,
      payments: payments.filter((x) => x.instituteSlug === i.slug),
    };
  });
}
