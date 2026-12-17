import Link from "next/link";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatPaise } from "@/modules/finance/money";
import { requirePermission } from "@/modules/identity-access/context";
import { listMyChildrenFees } from "@/modules/parent-portal";

export const dynamic = "force-dynamic";

const m = messages.parentPortal;

/** The fees tab (Phase 40): a summary for every child, linking to each child's page for invoices and receipts. */
export default async function ParentFeesPage() {
  const access = await requirePermission("portal.parent.access");
  const children = await listMyChildrenFees(getDb(), access);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.feesTitle}</h1>
        <p className="text-slate-700">{m.feesIntro}</p>
      </div>
      {children.length === 0 ? (
        <EmptyState title={m.none} />
      ) : (
        <ul className="flex flex-col gap-3">
          {children.map((child) => (
            <li key={child.studentId}>
              <Link
                href={`/parent/children/${child.studentId}`}
                className="flex min-h-14 items-center justify-between gap-3 rounded-md border border-slate-300 px-4 py-3 hover:bg-slate-50"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="text-wrap-name text-lg font-medium">
                    {child.fullName}
                  </span>
                  <span className="text-sm text-slate-700">
                    {!child.feesVisible
                      ? m.feesNotShared
                      : child.outstandingPaise === 0
                        ? m.feesAllPaid
                        : m.feesOutstandingLine.replace(
                            "{amount}",
                            formatPaise(child.outstandingPaise),
                          )}
                    {child.feesVisible && child.overduePaise > 0
                      ? ` · ${m.feesOverdueLine.replace("{amount}", formatPaise(child.overduePaise))}`
                      : ""}
                  </span>
                </span>
                <span aria-hidden="true">→</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
