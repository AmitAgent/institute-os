import {
  ClassChanges,
  TimetableWeek,
} from "@/components/portal/timetable-week";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { myClassChanges, myTimetable } from "@/modules/student-portal";

export const dynamic = "force-dynamic";

const m = messages.studentPortal;

/** The student's weekly timetable (Phase 47): published periods of their own sections and batches,
 * with periods a substitute takes this week (Phase 50). */
export default async function StudentTimetablePage() {
  const access = await requirePermission("portal.student.access");
  const db = getDb();
  const [periods, changes] = await Promise.all([
    myTimetable(db, access),
    myClassChanges(db, access),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.timetableTitle} description={m.timetableIntro} />
      {periods === null ? (
        <Alert variant="info">{m.notLinked}</Alert>
      ) : (
        <>
          <ClassChanges changes={changes ?? []} />
          <TimetableWeek periods={periods} />
        </>
      )}
    </div>
  );
}
