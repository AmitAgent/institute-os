import { and, eq, inArray, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { LedgerType, LedgerMethod } from "@/lib/db/schema";
import type { DbTransaction } from "@/modules/audit";
import { formatPaise } from "@/modules/finance/money";
import { SuperInputError } from "./input";

/**
 * The partnership's double-entry ledger (Phase 86, ADR-0097), in the control database. Everything is posted through
 * `post`, one at a time. The database works out balances and refuses a change, an unbalanced transaction, and business
 * cash below zero, so a mistake here cannot spoil the books.
 */
const la = schema.ledgerAccounts;
const lt = schema.ledgerTransactions;
const le = schema.ledgerEntries;

export const partnerAccount = (
  kind: "capital" | "drawings" | "current" | "owed",
  partnerId: string,
) => `${kind}:${partnerId}`;

export const txnNumber = (n: number) => `TXN-${String(n).padStart(6, "0")}`;

export type Line = { code: string; debit?: number; credit?: number };
export type Posting = {
  type: LedgerType;
  effectiveOn: string;
  purpose: string;
  lines: Line[];
  partnerId?: string | null;
  instituteSlug?: string | null;
  description?: string | null;
  reference?: string | null;
  method?: LedgerMethod | null;
  source?: { type: string; id: string };
  reversesId?: string;
  idempotencyKey?: string;
  /** Null: the server. */
  by: { id: string; email: string } | null;
};
export type Posted = { id: string; number: number };

/** Every change to the ledger waits here for the one before it, so balances and checks are never out of date. */
export const lockLedger = (tx: DbTransaction) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext('provider:ledger'))`);

const SHORT: Record<string, string> = {
  cash: "The business does not have this much cash. It has {left}.",
  owed: "The business does not owe this much. It owes {left}.",
};

/** Call `lockLedger` first in the same transaction. */
export async function post(tx: DbTransaction, input: Posting): Promise<Posted> {
  if (input.idempotencyKey) {
    const [again] = await tx
      .select({ number: lt.number })
      .from(lt)
      .where(eq(lt.idempotencyKey, input.idempotencyKey));
    if (again)
      throw new SuperInputError(
        `This form was already saved as ${txnNumber(again.number)}. Nothing was recorded twice.`,
      );
  }
  const accounts = new Map(
    (
      await tx
        .select()
        .from(la)
        .where(
          inArray(
            la.code,
            input.lines.map((l) => l.code),
          ),
        )
    ).map((a) => [a.code, a]),
  );
  let amount = 0;
  for (const line of input.lines) {
    const account = accounts.get(line.code);
    if (!account) throw new Error(`No ledger account ${line.code}`);
    amount += line.debit ?? 0;
    const sign =
      account.type === "asset" || account.type === "expense" ? 1 : -1;
    const after =
      account.balancePaise + sign * ((line.debit ?? 0) - (line.credit ?? 0));
    const short = SHORT[line.code.split(":")[0]!];
    if (after < 0 && short)
      throw new SuperInputError(
        short.replace("{left}", formatPaise(account.balancePaise)),
      );
  }
  const [last] = await tx
    .select({ n: sql<number>`coalesce(max(${lt.number}), 0)::int` })
    .from(lt);
  const [row] = await tx
    .insert(lt)
    .values({
      number: last!.n + 1,
      type: input.type,
      effectiveOn: input.effectiveOn,
      amountPaise: amount,
      partnerId: input.partnerId ?? null,
      instituteSlug: input.instituteSlug ?? null,
      purpose: input.purpose,
      description: input.description ?? null,
      reference: input.reference ?? null,
      method: input.method ?? null,
      sourceType: input.source?.type ?? null,
      sourceId: input.source?.id ?? null,
      reversesId: input.reversesId ?? null,
      idempotencyKey: input.idempotencyKey ?? null,
      createdBy: input.by?.id ?? null,
      createdByName: input.by?.email ?? "server",
    })
    .returning({ id: lt.id, number: lt.number });
  await tx.insert(le).values(
    input.lines.map((l) => ({
      transactionId: row!.id,
      accountId: accounts.get(l.code)!.id,
      debitPaise: l.debit ?? 0,
      creditPaise: l.credit ?? 0,
    })),
  );
  return row!;
}

/** The opposite of an earlier transaction. The earlier one stays. */
export async function reverse(
  tx: DbTransaction,
  id: string,
  input: Pick<Posting, "effectiveOn" | "purpose" | "by">,
): Promise<Posted> {
  const [old] = await tx.select().from(lt).where(eq(lt.id, id));
  if (!old || old.type === "reversal")
    throw new SuperInputError("This transaction cannot be reversed.");
  const [done] = await tx
    .select({ number: lt.number })
    .from(lt)
    .where(eq(lt.reversesId, id));
  if (done)
    throw new SuperInputError(
      `This was already reversed by ${txnNumber(done.number)}.`,
    );
  const entries = await tx
    .select({
      code: la.code,
      debit: le.debitPaise,
      credit: le.creditPaise,
    })
    .from(le)
    .innerJoin(la, eq(la.id, le.accountId))
    .where(eq(le.transactionId, id));
  return post(tx, {
    ...input,
    type: "reversal",
    partnerId: old.partnerId,
    instituteSlug: old.instituteSlug,
    reversesId: id,
    lines: entries.map((e) => ({
      code: e.code,
      debit: e.credit,
      credit: e.debit,
    })),
  });
}

/** What came in of the one-time fee per institute, without what was reversed. */
export async function setupPayments(
  db: Database | DbTransaction,
  slug?: string,
): Promise<Map<string, number>> {
  const rows = await db
    .select({
      slug: lt.instituteSlug,
      paise: sql<string>`sum(${lt.amountPaise})`,
    })
    .from(lt)
    .where(
      and(
        eq(lt.type, "setup_payment"),
        slug === undefined ? undefined : eq(lt.instituteSlug, slug),
        sql`not exists (select 1 from ledger_transactions r where r.reverses_id = "ledger_transactions"."id")`,
      ),
    )
    .groupBy(lt.instituteSlug);
  return new Map(rows.map((r) => [r.slug!, Number(r.paise)]));
}

/** A one-time fee recorded as paid before the ledger existed, and not brought in yet by `syncLedger`. In paise. */
export async function oldFeeWaiting(
  db: Database | DbTransaction,
  saved:
    | { id: string; setupPaidOn: string | null; setupFeePaise: number | null }
    | undefined,
): Promise<number> {
  if (!saved?.setupPaidOn) return 0;
  const [posted] = await db
    .select({ id: lt.id })
    .from(lt)
    .where(and(eq(lt.sourceType, "setup_fee"), eq(lt.sourceId, saved.id)));
  return posted ? 0 : (saved.setupFeePaise ?? 0);
}
