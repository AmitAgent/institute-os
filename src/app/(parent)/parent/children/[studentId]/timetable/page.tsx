import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ClassChanges,
  TimetableWeek,
} from "@/components/portal/timetable-week";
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
      <Link
        href={`/parent/children/${studentId}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {timetable.fullName}
      </Link>
      <h1 className="text-wrap-name text-2xl font-semibold">
        {m.childTimetableTitle.replace("{name}", timetable.fullName)}
      </h1>
      <ClassChanges changes={timetable.changes} />
      <TimetableWeek periods={timetable.periods} />
    </div>
  );
}
