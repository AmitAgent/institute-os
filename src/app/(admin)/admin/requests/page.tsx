import Link from "next/link";
import { RequestList } from "@/components/family-desk/request-list";
import type { FamilyRequestStatus } from "@/lib/db/schema/family-desk";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  listFamilyRequests,
  type FamilyRequestSummary,
} from "@/modules/family-desk";
import { requirePermission } from "@/modules/identity-access/context";
import { requireTenant } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";

const m = messages.familyDesk;
const FILTERS = ["open", "overdue", "mine", "closed"] as const;
type Filter = (typeof FILTERS)[number];

/** Family requests in my branches (Phase 46): open, overdue, mine, or finished. */
export default async function RequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>;
}) {
  const access = await requirePermission("complaints.read");
  const q = await searchParams;
  const show: Filter = FILTERS.includes(q.show as Filter)
    ? (q.show as Filter)
    : "open";
  const db = getDb();
  const tenant = await requireTenant();
  let items: FamilyRequestSummary[];
  if (show === "closed") {
    const [resolved, closed] = await Promise.all(
      (["resolved", "closed"] as FamilyRequestStatus[]).map((status) =>
        listFamilyRequests(db, access, { status }),
      ),
    );
    items = [...resolved!, ...closed!];
  } else if (show === "overdue") {
    items = await listFamilyRequests(db, access, { overdueOnly: true });
  } else {
    const all = await listFamilyRequests(db, access, {
      mine: show === "mine",
    });
    items = all.filter(
      (r) => r.status === "open" || r.status === "in_progress",
    );
  }
  const labels: Record<Filter, string> = {
    open: m.filterAll,
    overdue: m.filterOverdue,
    mine: m.filterMine,
    closed: m.filterClosed,
  };
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.requestsTitle}</h1>
        <p className="text-slate-700">{m.requestsIntro}</p>
      </div>
      <nav className="flex flex-wrap gap-3" aria-label={m.requestsTitle}>
        {FILTERS.map((f) => (
          <Link
            key={f}
            href={`/admin/requests?show=${f}`}
            aria-current={f === show ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-md border px-3 ${
              f === show
                ? "border-indigo-700 bg-indigo-50 font-medium"
                : "border-slate-300"
            }`}
          >
            {labels[f]}
          </Link>
        ))}
      </nav>
      <RequestList items={items} zone={tenant.settings.timezone} />
    </div>
  );
}
