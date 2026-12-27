import { notFound } from "next/navigation";
import {
  ClassChanges,
  TimetableWeek,
} from "@/components/portal/timetable-week";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { getMyChildTimetable } from "@/modules/parent-portal";

export const dynamic = "force-dynamic";

const m = messages.studentPortal;

/**
 * A child's weekly timetable in the parent portal (Phase 47): young students use a parent's login and choose the
 * child. Only a child this parent may see.
 */
export default async function ChildTimetablePage({
  params,
}: {
  params: Promise<{ studentId: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { studentId } = await params;
  const timetable = await getMyChildTimetable(getDb(), access, studentId);
  if (!timetable) notFound();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{
          href: `/parent/children/${studentId}`,
          label: timetable.fullName,
        }}
        title={m.childTimetableTitle.replace("{name}", timetable.fullName)}
      />
      <ClassChanges changes={timetable.changes} />
      <TimetableWeek periods={timetable.periods} />
    </div>
  );
}
