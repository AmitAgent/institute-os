import { RowLinks } from "@/components/portal/row-links";
import { EmptyState } from "@/components/ui/states";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { listMyChildren } from "@/modules/parent-portal";

export const dynamic = "force-dynamic";

const m = messages.parentPortal;

/** Attendance in the parent menu: pick a child (Phase 21A.2). */
export default async function ParentAttendancePage() {
  const access = await requirePermission("portal.parent.access");
  const children = await listMyChildren(getDb(), access);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.attendanceHeading} description={m.attendanceIntro} />
      {children.length === 0 ? (
        <EmptyState title={m.none} />
      ) : (
        <RowLinks
          items={children.map((child) => ({
            href: `/parent/children/${child.studentId}/attendance`,
            title: child.fullName,
          }))}
        />
      )}
    </div>
  );
}
