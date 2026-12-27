import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { CourseForm } from "@/components/academics/coaching-forms";
import { StatusBadge } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listBatches, listCourses } from "@/modules/academics-coaching";
import { listPairOptions } from "@/modules/academics-school";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { createCourseAction } from "./actions";

const m = messages.coaching;
const a = messages.academics;

export default async function CoachingCoursesPage() {
  const access = await requirePermission("academics.read");
  const db = getDb();
  const canManage = can(access, "academics.manage");
  const [courses, batches, pairs] = await Promise.all([
    listCourses(db, access, { includeArchived: true }),
    listBatches(db, access),
    canManage ? listPairOptions(db, access) : [],
  ]);
  const coachingPairs = pairs.filter((p) => p.academicModel === "coaching");
  const batchCount = new Map<string, number>();
  for (const batch of batches) {
    batchCount.set(batch.courseId, (batchCount.get(batch.courseId) ?? 0) + 1);
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/academics", label: a.backToAcademics }}
        title={m.title}
        description={m.intro}
      />
      {!hasAllBranches(access) ? (
        <Alert variant="info">{a.limitedNote}</Alert>
      ) : null}
      <Table
        caption={m.title}
        headers={[m.courseName, a.program, m.batchCount, a.status, ""]}
        emptyTitle={m.noCourses}
        rows={courses.map((course) => [
          <span key="n" className="font-medium">
            {course.name}
          </span>,
          `${course.programName} · ${course.branchName}`,
          batchCount.get(course.id) ?? 0,
          <StatusBadge key="s" archived={course.archivedAt !== null} />,
          <Link
            key="o"
            href={`/admin/academics/coaching/courses/${course.id}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {a.open}
            <span className="sr-only"> {course.name}</span>
          </Link>,
        ])}
      />
      {canManage ? (
        coachingPairs.length > 0 ? (
          <details className="rounded-card border border-line bg-surface p-card shadow-card">
            <summary className="min-h-11 cursor-pointer py-2 font-medium">
              {m.addCourse}
            </summary>
            <div className="mt-4 max-w-2xl">
              <CourseForm
                action={createCourseAction}
                pairs={coachingPairs.map((pair) => ({
                  value: pair.id,
                  label: `${pair.programName} · ${pair.branchName}`,
                }))}
              />
            </div>
          </details>
        ) : (
          <Alert variant="info">{m.noCoachingPairs}</Alert>
        )
      ) : null}
    </div>
  );
}
