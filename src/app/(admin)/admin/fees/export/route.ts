import { getDb } from "@/lib/db";
import { toCsv } from "@/lib/csv";
import type { MoneyOutMethod } from "@/lib/db/schema/finance";
import {
  auditExport,
  CASHBOOK_METHODS,
  dailyCashbook,
  listExpenses,
  methodReconciliation,
  monthlyMoneyOut,
  parseDayRange,
  parseMonthRange,
  ReportRangeError,
  reportToday,
} from "@/modules/finance";
import { requireApiPermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };
const rupees = (paise: number) => (paise / 100).toFixed(2);

/**
 * Report exports as CSV (Phase 42). Needs `fees.export` plus what the report itself needs; every download is
 * audited with the report and its range (never its rows). Amounts in rupees with two decimals.
 */
export async function GET(request: Request) {
  const result = await requireApiPermission("fees.export");
  if (result instanceof Response) return result;
  const access = result.access;
  const url = new URL(request.url);
  const report = url.searchParams.get("report") ?? "";
  const input = {
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
  };
  const db = getDb();
  const today = await reportToday(db, access);
  let csv: string;
  try {
    if (
      report === "cashbook" ||
      report === "reconciliation" ||
      report === "expenses"
    ) {
      if (!can(access, "expenses.read"))
        return Response.json(
          { error: "forbidden" },
          { status: 403, headers: noStore },
        );
    }
    if (report === "cashbook") {
      const range = parseDayRange(input, today, 366);
      const book = await dailyCashbook(db, access, range);
      csv = toCsv(
        [
          "day",
          ...CASHBOOK_METHODS.flatMap((k) => [`${k}_in`, `${k}_out`]),
          "net",
        ],
        book.days.map((d) => [
          d.day,
          ...CASHBOOK_METHODS.flatMap((k) => [
            rupees(d.byMethod[k].inPaise),
            rupees(d.byMethod[k].outPaise),
          ]),
          rupees(d.inPaise - d.outPaise),
        ]),
      );
      await auditExport(db, access, report, range, book.days.length);
    } else if (report === "reconciliation") {
      const range = parseDayRange(input, today, 366);
      const method = url.searchParams.get("method") ?? "";
      if (!(CASHBOOK_METHODS as string[]).includes(method))
        return Response.json(
          { error: "not_found" },
          { status: 404, headers: noStore },
        );
      const rec = await methodReconciliation(
        db,
        access,
        range,
        method as MoneyOutMethod,
      );
      csv = toCsv(
        ["day", "kind", "reference", "label", "in", "out"],
        rec.lines.map((l) => [
          l.day,
          l.kind,
          l.reference,
          l.label,
          l.direction === "in" ? rupees(l.paise) : "",
          l.direction === "out" ? rupees(l.paise) : "",
        ]),
      );
      await auditExport(
        db,
        access,
        report,
        { ...range, method },
        rec.lines.length,
      );
    } else if (report === "expenses") {
      const range = parseDayRange(input, today, 366);
      const rows = await listExpenses(db, access, range);
      csv = toCsv(
        [
          "paid_on",
          "branch",
          "category",
          "amount",
          "method",
          "reference",
          "paid_by",
          "payee",
          "voided",
        ],
        rows.map((e) => [
          e.paidOn,
          e.branchName,
          e.categoryName,
          rupees(e.amountPaise),
          e.method,
          e.reference,
          e.paidBy,
          e.payee,
          e.voided ? "yes" : "",
        ]),
      );
      await auditExport(db, access, report, range, rows.length);
    } else if (report === "money-out") {
      const range = parseMonthRange(input, today);
      const months = await monthlyMoneyOut(db, access, range);
      csv = toCsv(
        ["month", "concessions", "refunds", "adjustments", "expenses"],
        months.map((r) => [
          r.month,
          rupees(r.concessionsPaise),
          rupees(r.refundsPaise),
          rupees(r.adjustmentsPaise),
          rupees(r.expensesPaise),
        ]),
      );
      await auditExport(db, access, report, range, months.length);
    } else {
      return Response.json(
        { error: "not_found" },
        { status: 404, headers: noStore },
      );
    }
  } catch (error) {
    if (error instanceof ReportRangeError)
      return Response.json(
        { error: "bad_range" },
        { status: 400, headers: noStore },
      );
    throw error;
  }
  return new Response(csv, {
    headers: {
      ...noStore,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${report}-${input.from ?? today}.csv"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
