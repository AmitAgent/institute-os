import { RowLinks } from "@/components/portal/row-links";
import { EmptyState } from "@/components/ui/states";
import { PageHeader } from "@/components/ui/page-header";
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
      <PageHeader title={m.feesTitle} description={m.feesIntro} />
      {children.length === 0 ? (
        <EmptyState title={m.none} />
      ) : (
        <RowLinks
          items={children.map((child) => ({
            href: `/parent/children/${child.studentId}`,
            title: child.fullName,
            note: (
              <>
                {!child.feesVisible
                  ? m.feesNotShared
                  : child.outstandingPaise === 0
                    ? m.feesAllPaid
                    : m.feesOutstandingLine.replace(
                        "{amount}",
                        formatPaise(child.outstandingPaise),
                      )}
                {child.feesVisible && child.overduePaise > 0 ? (
                  <span className="font-medium text-danger">
                    {` · ${m.feesOverdueLine.replace("{amount}", formatPaise(child.overduePaise))}`}
                  </span>
                ) : null}
              </>
            ),
          }))}
        />
      )}
    </div>
  );
}
