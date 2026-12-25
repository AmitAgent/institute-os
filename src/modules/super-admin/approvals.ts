import { and, desc, eq, sql, type AnyColumn } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { getControlDb, schema } from "@/lib/db";
import {
  LEDGER_METHODS,
  type PartnerApprovalAction,
  type PartnerApprovalPayload,
} from "@/lib/db/schema";
import type { DbTransaction } from "@/modules/audit";
import { formatPaise } from "@/modules/finance/money";
import { auditedAction } from "./audit";
import { getBalances } from "./finance";
import {
  optionalText,
  parseInput,
  providerToday,
  requiredText,
  rupeesField,
  SuperInputError,
} from "./input";
import {
  lockLedger,
  partnerAccount,
  post,
  reverse,
  txnNumber,
  type Line,
  type Posted,
} from "./ledger";
import type { PartnerActor } from "./partners";

/**
 * What needs both partners (Phase 90, ADR-0097): reversing a transaction, sharing profit or loss, paying shared profit
 * out, and other large decisions. One asks, the other decides; the database refuses the same partner twice. The ledger
 * is written at the moment of the yes, with the money rules checked again.
 */
const fa = schema.financeApprovals;
const lt = schema.ledgerTransactions;

/** Splits by share. What is left over from rounding goes to the first. */
export function splitByShare(
  amount: number,
  partners: { id: string; shareBps: number }[],
): Map<string, number> {
  const parts = new Map(
    partners.map((p) => [p.id, Math.trunc((amount * p.shareBps) / 10_000)]),
  );
  const rest = amount - [...parts.values()].reduce((a, b) => a + b, 0);
  if (partners[0]) parts.set(partners[0].id, parts.get(partners[0].id)! + rest);
  return parts;
}

type Action = {
  /** Throws when it is not possible now. */
  check: (tx: DbTransaction, p: PartnerApprovalPayload) => Promise<void>;
  run: (
    tx: DbTransaction,
    p: PartnerApprovalPayload,
    note: string,
    by: PartnerActor,
  ) => Promise<Posted | null>;
};

const ACTIONS: Record<PartnerApprovalAction, Action> = {
  reversal: {
    async check(tx, p) {
      const [row] = await tx
        .select()
        .from(lt)
        .where(eq(lt.id, p.transactionId!));
      if (!row || row.type === "reversal")
        throw new SuperInputError("This transaction cannot be reversed.");
      if (row.sourceType === "recharge")
        throw new SuperInputError(
          "Cancel this recharge on the institute's page. The ledger then follows.",
        );
    },
    run: (tx, p, note, by) =>
      reverse(tx, p.transactionId!, {
        effectiveOn: providerToday(),
        purpose: note,
        by,
      }),
  },
  profit_share: {
    async check(tx, p) {
      const { unshared } = await getBalances(tx);
      const amount = p.amountPaise!;
      if (amount > 0 ? amount > unshared : amount < unshared || !amount)
        throw new SuperInputError(
          unshared < 0
            ? `There is a loss of ${formatPaise(-unshared)} to share.`
            : `There is ${formatPaise(unshared)} of profit to share.`,
        );
    },
    async run(tx, p, note, by) {
      const amount = p.amountPaise!;
      const { partners } = await getBalances(tx);
      const side = (paise: number, profit: "debit" | "credit") => ({
        [amount > 0 ? profit : profit === "debit" ? "credit" : "debit"]:
          Math.abs(paise),
      });
      const lines: Line[] = [
        { code: "retained", ...side(amount, "debit") },
        ...[...splitByShare(amount, partners)]
          .filter(([, paise]) => paise !== 0)
          .map(([id, paise]) => ({
            code: partnerAccount("current", id),
            ...side(paise, "credit"),
          })),
      ];
      return post(tx, {
        type: "profit_share",
        effectiveOn: providerToday(),
        purpose: note,
        by,
        lines,
      });
    },
  },
  distribution: {
    async check(tx, p) {
      const { partners, cash } = await getBalances(tx);
      const partner = partners.find((x) => x.id === p.partnerId);
      if (!partner) throw new SuperInputError("Choose a partner.");
      if (p.amountPaise! > partner.current)
        throw new SuperInputError(
          `${partner.name} has ${formatPaise(Math.max(partner.current, 0))} of shared profit in the business.`,
        );
      if (p.amountPaise! > cash)
        throw new SuperInputError(
          `The business does not have this much cash. It has ${formatPaise(cash)}.`,
        );
    },
    run: (tx, p, note, by) =>
      post(tx, {
        type: "distribution",
        effectiveOn: providerToday(),
        purpose: note,
        partnerId: p.partnerId,
        method: p.method,
        reference: p.reference,
        by,
        lines: [
          {
            code: partnerAccount("current", p.partnerId!),
            debit: p.amountPaise,
          },
          { code: "cash", credit: p.amountPaise },
        ],
      }),
  },
  decision: { check: async () => {}, run: async () => null },
};

async function propose(
  actor: PartnerActor,
  action: PartnerApprovalAction,
  payload: PartnerApprovalPayload,
  note: string,
): Promise<void> {
  await auditedAction(
    getControlDb(),
    actor,
    {
      action: `finance.ask_${action}`,
      instituteSlug: null,
      details: { ...payload },
    },
    () =>
      getControlDb().transaction(async (tx) => {
        await lockLedger(tx);
        await ACTIONS[action].check(tx, payload);
        const open = await tx
          .select({ payload: fa.payload })
          .from(fa)
          .where(and(eq(fa.action, action), eq(fa.status, "waiting")));
        // Two open requests of one kind would not see each other's amounts. Decisions are only words.
        if (
          action === "reversal"
            ? open.some(
                (o) => o.payload.transactionId === payload.transactionId,
              )
            : action !== "decision" && open.length
        )
          throw new SuperInputError(
            "A request like this is already waiting. Decide that one first.",
          );
        await tx
          .insert(fa)
          .values({ action, payload, note, requestedBy: actor.partnerId });
      }),
  );
}

const note = requiredText(200);

export async function proposeReversal(
  actor: PartnerActor,
  input: { number: string; note: string },
): Promise<void> {
  const data = parseInput(
    z.object({
      note,
      number: z
        .string()
        .trim()
        .regex(/^(TXN-)?\d{1,9}$/i, "Give a number such as TXN-000012."),
    }),
    input,
  );
  const [row] = await getControlDb()
    .select({ id: lt.id })
    .from(lt)
    .where(eq(lt.number, Number(data.number.replace(/\D/g, ""))));
  if (!row)
    throw new SuperInputError("There is no such transaction.", {
      number: "There is no such transaction.",
    });
  await propose(actor, "reversal", { transactionId: row.id }, data.note);
}

/** The amount is given for a profit. A loss is always shared whole. */
export async function proposeProfitShare(
  actor: PartnerActor,
  input: { amount: string; note: string },
): Promise<void> {
  const { unshared } = await getBalances();
  const data = parseInput(
    z.object({ note, amount: unshared < 0 ? z.string() : rupeesField }),
    input,
  );
  const amountPaise = typeof data.amount === "number" ? data.amount : unshared;
  await propose(actor, "profit_share", { amountPaise }, data.note);
}

export async function proposeDistribution(
  actor: PartnerActor,
  input: {
    partner: string;
    amount: string;
    method: string;
    reference: string;
    note: string;
  },
): Promise<void> {
  const data = parseInput(
    z.object({
      note,
      partner: z.uuid("Choose a partner."),
      amount: rupeesField,
      method: z.enum(LEDGER_METHODS, "Choose how it is paid."),
      reference: optionalText(100),
    }),
    input,
  );
  await propose(
    actor,
    "distribution",
    {
      partnerId: data.partner,
      amountPaise: data.amount,
      method: data.method,
      reference: data.reference,
    },
    data.note,
  );
}

/** A price, the shares, or anything else both must agree on. Kept in words; nothing changes by itself. */
export async function proposeDecision(
  actor: PartnerActor,
  input: { note: string },
): Promise<void> {
  const data = parseInput(z.object({ note: requiredText(1000) }), input);
  await propose(actor, "decision", {}, data.note);
}

export async function decideApproval(
  actor: PartnerActor,
  id: string,
  decision: "approved" | "refused" | "withdrawn",
): Promise<Posted | null> {
  if (!z.uuid().safeParse(id).success)
    throw new SuperInputError("This request was not found.");
  return auditedAction(
    getControlDb(),
    actor,
    {
      action: `finance.${decision}`,
      instituteSlug: null,
      details: { approvalId: id },
    },
    () =>
      getControlDb().transaction(async (tx) => {
        await lockLedger(tx);
        const [row] = await tx.select().from(fa).where(eq(fa.id, id));
        if (row?.status !== "waiting")
          throw new SuperInputError("This request was already decided.");
        const own = row.requestedBy === actor.partnerId;
        if (own !== (decision === "withdrawn"))
          throw new SuperInputError(
            own
              ? "You asked for this. The other partner decides."
              : "Only the partner who asked can take it back.",
          );
        await tx
          .update(fa)
          .set({
            status: decision,
            decidedBy: actor.partnerId,
            decidedAt: new Date(),
          })
          .where(eq(fa.id, id));
        if (decision !== "approved") return null;
        await ACTIONS[row.action].check(tx, row.payload);
        return ACTIONS[row.action].run(tx, row.payload, row.note, actor);
      }),
    (posted) => (posted ? { transaction: posted.number } : {}),
  );
}

const sqlText = (id: AnyColumn, key: "transactionId" | "partnerId") =>
  sql`${id}::text = ${fa.payload}->>${sql.raw(`'${key}'`)}`;

export async function listApprovals() {
  const asked = alias(schema.partners, "asked");
  const decided = alias(schema.partners, "decided");
  const paid = alias(schema.partners, "paid");
  const rows = await getControlDb()
    .select({
      id: fa.id,
      action: fa.action,
      payload: fa.payload,
      note: fa.note,
      status: fa.status,
      requestedBy: fa.requestedBy,
      requestedByName: asked.name,
      decidedByName: decided.name,
      decidedAt: fa.decidedAt,
      createdAt: fa.createdAt,
      transaction: lt.number,
      transactionPurpose: lt.purpose,
      transactionPaise: lt.amountPaise,
      paidName: paid.name,
    })
    .from(fa)
    .innerJoin(asked, eq(asked.id, fa.requestedBy))
    .leftJoin(decided, eq(decided.id, fa.decidedBy))
    // As text: a payload without the key is null, never an error.
    .leftJoin(lt, sqlText(lt.id, "transactionId"))
    .leftJoin(paid, sqlText(paid.id, "partnerId"))
    .orderBy(desc(fa.createdAt))
    .limit(200);
  return rows.map((r) => ({
    ...r,
    transaction: r.transaction === null ? null : txnNumber(r.transaction),
  }));
}
