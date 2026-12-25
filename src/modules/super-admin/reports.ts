import { and, eq, gte, lt as before, sql } from "drizzle-orm";
import { getControlDb, schema } from "@/lib/db";
import { addMonths } from "@/modules/maintenance";

/**
 * Income and cost per institute and month (Phase 83, ADR-0096), since Phase 89 from the ledger (ADR-0097): by the day
 * the money moved. A reversal counts on its own day. WhatsApp, AI and payment gateway charges are paid by each institute
 * itself (ADR-0091), so they are not here.
 */
export type Entry = {
  slug: string | null;
  month: string;
  amountPaise: number;
  kind: "maintenance" | "setup" | "expense";
};
export type ReportRow = {
  slug: string | null;
  maintenance: number;
  setup: number;
  expense: number;
  result: number;
};

/** Pure: totals per institute for one month (YYYY-MM). Shared costs have no slug and come last. */
export function monthReport(entries: Entry[], month: string): ReportRow[] {
  const rows = new Map<string | null, ReportRow>();
  for (const e of entries) {
    if (e.month !== month) continue;
    const row = rows.get(e.slug) ?? {
      slug: e.slug,
      maintenance: 0,
      setup: 0,
      expense: 0,
      result: 0,
    };
    row[e.kind] += e.amountPaise;
    row.result = row.maintenance + row.setup - row.expense;
    rows.set(e.slug, row);
  }
  return [...rows.values()].sort((a, b) =>
    a.slug === null ? 1 : b.slug === null ? -1 : a.slug.localeCompare(b.slug),
  );
}

export const sumRows = (rows: ReportRow[]): Omit<ReportRow, "slug"> =>
  rows.reduce(
    (sum, r) => ({
      maintenance: sum.maintenance + r.maintenance,
      setup: sum.setup + r.setup,
      expense: sum.expense + r.expense,
      result: sum.result + r.result,
    }),
    { maintenance: 0, setup: 0, expense: 0, result: 0 },
  );

/** The 12 months up to `month`, newest first. */
export const lastMonths = (month: string) =>
  Array.from({ length: 12 }, (_, i) =>
    addMonths(`${month}-01`, -i).slice(0, 7),
  );

const KINDS: Record<string, Entry["kind"]> = {
  "revenue:maintenance": "maintenance",
  "revenue:setup": "setup",
  expense: "expense",
};

export async function getReport(month: string) {
  const months = lastMonths(month);
  const t = schema.ledgerTransactions;
  const e = schema.ledgerEntries;
  const a = schema.ledgerAccounts;
  const at = sql<string>`to_char(${t.effectiveOn}, 'YYYY-MM')`;
  const found = await getControlDb()
    .select({
      slug: t.instituteSlug,
      month: at,
      code: a.code,
      credit: sql<string>`sum(${e.creditPaise} - ${e.debitPaise})`,
    })
    .from(e)
    .innerJoin(t, eq(t.id, e.transactionId))
    .innerJoin(a, eq(a.id, e.accountId))
    .where(
      and(
        sql`${a.type} IN ('income', 'expense')`,
        gte(t.effectiveOn, `${months.at(-1)}-01`),
        before(t.effectiveOn, addMonths(`${month}-01`, 1)),
      ),
    )
    .groupBy(t.instituteSlug, at, a.code);
  const entries = found.map((r): Entry => {
    const kind = KINDS[r.code]!;
    return {
      slug: r.slug,
      month: r.month,
      kind,
      amountPaise: Number(r.credit) * (kind === "expense" ? -1 : 1),
    };
  });
  const rows = monthReport(entries, month);
  return {
    rows,
    total: sumRows(rows),
    year: months.map((m) => ({
      month: m,
      ...sumRows(monthReport(entries, m)),
    })),
  };
}
