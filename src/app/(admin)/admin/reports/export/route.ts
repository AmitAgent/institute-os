import { getDb } from "@/lib/db";
import { toCsv } from "@/lib/csv";
import { requireApiPermission } from "@/modules/identity-access/context";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import {
  dashboardToday,
  exportOwnerReport,
  OwnerReportFilterError,
  parseOwnerReportFilter,
} from "@/modules/reporting";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "private, no-store" };

/** The owner report as CSV (Phase 45). Needs `reports.export`; every download is audited with its filter. */
export async function GET(request: Request) {
  const result = await requireApiPermission("reports.export");
  if (result instanceof Response) return result;
  const access = result.access;
  const db = getDb();
  const params = Object.fromEntries(new URL(request.url).searchParams);
  let rows: string[][];
  let label: string;
  try {
    const filter = parseOwnerReportFilter(
      access,
      params,
      await dashboardToday(db, access),
    );
    rows = await exportOwnerReport(db, access, filter);
    label = `${filter.period}-${filter.value}`;
  } catch (error) {
    if (error instanceof OwnerReportFilterError)
      return Response.json(
        { error: "bad_filter" },
        { status: 400, headers: noStore },
      );
    if (error instanceof AccessDeniedError)
      return Response.json(
        { error: "forbidden" },
        { status: 403, headers: noStore },
      );
    throw error;
  }
  const [head, ...body] = rows;
  return new Response(toCsv(head!, body), {
    headers: {
      ...noStore,
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="owner-report-${label}.csv"`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
