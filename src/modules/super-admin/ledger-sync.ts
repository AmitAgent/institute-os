import { isNotNull } from "drizzle-orm";
import { getControlDb, schema } from "@/lib/db";
import { MAINTENANCE_FEE_PAISE } from "@/lib/db/schema";
import { SuperInputError } from "./input";
import { listPaidRecharges } from "./institutes";
import { lockLedger, post, reverse, type Posting } from "./ledger";
import { providerToday } from "./input";

/**
 * Brings into the ledger what is recorded elsewhere (Phase 88, ADR-0097): recharges, which are in each institute's
 * database, and once the one-time fees, costs and helper payments from before the ledger. Two databases cannot share one
 * transaction, so this may be run at any time and again: a source is posted once (a unique index), and a recharge
 * cancelled later is reversed.
 */
export type LedgerGap = {
  kind:
    "recharge" | "recharge_cancelled" | "setup_fee" | "cost" | "helper_payment";
  id: string;
  slug: string | null;
  day: string;
  amountPaise: number;
  /** Only after a try: why it could not be posted. */
  reason?: string;
};
type Item = LedgerGap & {
  posting: Omit<Posting, "by" | "effectiveOn" | "source">;
};

async function findGaps(): Promise<{ items: Item[]; unreachable: string[] }> {
  const control = getControlDb();
  const lt = schema.ledgerTransactions;
  const pi = schema.providerInstitutes;
  const pp = schema.providerHelperPayments;
  const [{ recharges, unreachable }, fees, costs, helperPaid, posted] =
    await Promise.all([
      listPaidRecharges(),
      control.select().from(pi).where(isNotNull(pi.setupPaidOn)),
      control.select().from(schema.providerCosts),
      control.select().from(pp),
      control
        .select({
          id: lt.id,
          type: lt.sourceType,
          source: lt.sourceId,
          reverses: lt.reversesId,
        })
        .from(lt),
    ]);
  const known = new Map(
    posted.filter((x) => x.type).map((x) => [`${x.type}:${x.source}`, x.id]),
  );
  const reversed = new Set(posted.map((x) => x.reverses));
  const income = (code: string, amount: number) => [
    { code: "cash", debit: amount },
    { code, credit: amount },
  ];
  const expense = (amount: number) => [
    { code: "expense", debit: amount },
    { code: "cash", credit: amount },
  ];
  const items: Item[] = [];
  const cancelled: Item[] = [];
  for (const r of recharges) {
    const at = known.get(`recharge:${r.id}`);
    const item = {
      id: r.id,
      slug: r.slug,
      day: r.paidOn,
      amountPaise: r.amountPaise,
    };
    const posting = {
      type: "maintenance_payment" as const,
      purpose: `Maintenance, ${Math.round(r.amountPaise / MAINTENANCE_FEE_PAISE)} month(s)`,
      instituteSlug: r.slug,
      reference: r.reference,
      lines: income("revenue:maintenance", r.amountPaise),
    };
    if (!r.cancelled && !at) items.push({ ...item, kind: "recharge", posting });
    if (r.cancelled && at && !reversed.has(at))
      cancelled.push({ ...item, id: at, kind: "recharge_cancelled", posting });
  }
  for (const f of fees)
    if (f.setupFeePaise && !known.has(`setup_fee:${f.id}`))
      items.push({
        kind: "setup_fee",
        id: f.id,
        slug: f.slug,
        day: f.setupPaidOn!,
        amountPaise: f.setupFeePaise,
        posting: {
          type: "setup_payment",
          purpose: "One-time fee",
          instituteSlug: f.slug,
          reference: f.setupReference,
          lines: income("revenue:setup", f.setupFeePaise),
        },
      });
  const byDay = (a: Item, b: Item) => a.day.localeCompare(b.day);
  items.sort(byDay);
  const spent: Item[] = [
    ...costs.map((c): Item => ({
      kind: "cost",
      id: c.id,
      slug: c.instituteSlug,
      day: c.paidOn,
      amountPaise: c.amountPaise,
      posting: {
        type: "expense",
        purpose: c.label,
        instituteSlug: c.instituteSlug,
        lines: expense(c.amountPaise),
      },
    })),
    ...helperPaid
      .filter((x) => !x.cancelNote)
      .map((x): Item => ({
        kind: "helper_payment",
        id: x.id,
        slug: x.instituteSlug,
        day: x.paidOn,
        amountPaise: x.amountPaise,
        posting: {
          type: "expense",
          purpose: "Helper payment",
          instituteSlug: x.instituteSlug,
          reference: x.reference,
          lines: expense(x.amountPaise),
        },
      })),
  ]
    .filter((x) => !known.has(`${x.kind}:${x.id}`))
    .sort(byDay);
  // Money in first, so that money out finds the cash that was there.
  return { items: [...items, ...cancelled, ...spent], unreachable };
}

const plain = ({ kind, id, slug, day, amountPaise }: Item): LedgerGap => ({
  kind,
  id,
  slug,
  day,
  amountPaise,
});

/** What the ledger does not have yet. Changes nothing. */
export async function ledgerGaps() {
  const { items, unreachable } = await findGaps();
  return { gaps: items.map(plain), unreachable };
}

export async function syncLedger(
  by: Posting["by"],
): Promise<{ posted: number; waiting: LedgerGap[]; unreachable: string[] }> {
  const { items, unreachable } = await findGaps();
  const waiting: LedgerGap[] = [];
  let posted = 0;
  for (const item of items) {
    try {
      await getControlDb().transaction(async (tx) => {
        await lockLedger(tx);
        if (item.kind === "recharge_cancelled")
          await reverse(tx, item.id, {
            effectiveOn: providerToday(),
            purpose: "Recharge cancelled",
            by,
          });
        else
          await post(tx, {
            ...item.posting,
            effectiveOn: item.day,
            source: { type: item.kind, id: item.id },
            by,
          });
      });
      posted++;
    } catch (error) {
      if (isDuplicate(error)) continue; // Another run was faster.
      if (!(error instanceof SuperInputError)) throw error;
      waiting.push({ ...plain(item), reason: error.message });
    }
  }
  return { posted, waiting, unreachable };
}

function isDuplicate(error: unknown): boolean {
  const e = error as { code?: string; cause?: unknown } | undefined;
  return e?.code === "23505" || (e?.cause ? isDuplicate(e.cause) : false);
}
