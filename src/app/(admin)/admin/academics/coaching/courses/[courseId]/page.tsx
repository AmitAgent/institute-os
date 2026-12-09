import Link from "next/link";
import { notFound } from "next/navigation";
import { ArchiveForm } from "@/components/academics/forms";
import {
  BatchForm,
  CourseForm,
  SubjectLinkForm,
  UnlinkSubjectForm,
} from "@/components/academics/coaching-forms";
import { StatusBadge } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  getBatch,
  getCourse,
  listBatches,
  listCourseSubjects,
  summariseSlots,
} from "@/modules/academics-coaching";
import { listSubjects } from "@/modules/academics-school";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  archiveCourseAction,
  createBatchAction,
  linkSubjectAction,
  renameCourseAction,
  restoreCourseAction,
  unlinkSubjectAction,
} from "../../actions";

const m = messages.coaching;
const a = messages.academics;

export default async function CoursePage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const access = await requirePermission("academics.read");
  const { courseId } = await params;
  const db = getDb();
  const course = await getCourse(db, access, courseId);
  if (!course) notFound();
  const archived = course.archivedAt !== null;
  const canManage = can(access, "academics.manage");

  const [batchRows, linked, programSubjects] = await Promise.all([
    listBatches(db, access, { courseId: course.id, includeArchived: true }),
    listCourseSubjects(db, access, course.id),
    canManage && !archived
      ? listSubjects(db, access, { branchProgramId: course.branchProgramId })
      : [],
  ]);
  const details = await Promise.all(
    batchRows.map((batch) => getBatch(db, access, batch.id)),
  );
  const linkedIds = new Set(linked.map((s) => s.subjectId));
  const linkable = programSubjects.filter((s) => !linkedIds.has(s.id));

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <Link
        href="/admin/academics/coaching"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToCourses}
      </Link>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{course.name}</h1>
          <StatusBadge archived={archived} />
        </div>
        <p className="text-slate-700">
          {course.programName} · {course.branchName}
        </p>
      </div>
      {archived ? <Alert variant="warning">{a.archivedBanner}</Alert> : null}
      {!canManage ? <Alert variant="info">{a.readOnlyNote}</Alert> : null}

      {canManage && !archived ? (
        <div className="max-w-2xl">
          <CourseForm
            action={renameCourseAction}
            courseId={course.id}
            current={{ name: course.name }}
          />
        </div>
      ) : null}

      <section aria-labelledby="subjects" className="flex flex-col gap-3">
        <h2 id="subjects" className="text-lg font-semibold">
          {m.courseSubjects}
        </h2>
        <p className="text-slate-700">{m.courseSubjectsIntro}</p>
        <Table
          caption={m.courseSubjects}
          headers={[a.subjectName, ...(canManage && !archived ? [""] : [])]}
          emptyTitle={m.noCourseSubjects}
          rows={linked.map((subject) => [
            subject.name,
            ...(canManage && !archived
              ? [
                  <UnlinkSubjectForm
                    key="u"
                    action={unlinkSubjectAction}
                    courseId={course.id}
                    subjectId={subject.subjectId}
                    subjectName={subject.name}
                  />,
                ]
              : []),
          ])}
        />
        {canManage && !archived ? (
          linkable.length > 0 ? (
            <SubjectLinkForm
              action={linkSubjectAction}
              courseId={course.id}
              subjects={linkable.map((s) => ({ value: s.id, label: s.name }))}
            />
          ) : (
            <p className="text-sm text-slate-700">{m.noSubjectsToLink}</p>
          )
        ) : null}
      </section>

      <section aria-labelledby="batches" className="flex flex-col gap-3">
        <h2 id="batches" className="text-lg font-semibold">
          {m.batches}
        </h2>
        <p className="text-slate-700">{m.batchesIntro}</p>
        <Table
          caption={m.batches}
          headers={[m.batchName, m.seats, m.timingsHeading, a.status, ""]}
          emptyTitle={m.noBatches}
          rows={batchRows.map((batch, index) => [
            <span key="n" className="font-medium">
              {batch.name}
            </span>,
            batch.capacity ?? m.noLimit,
            summariseSlots(details[index]?.slots ?? []) || m.noTimings,
            <StatusBadge key="s" archived={batch.archivedAt !== null} />,
            <Link
              key="o"
              href={`/admin/academics/coaching/batches/${batch.id}`}
              className="inline-flex min-h-11 items-center underline"
            >
              {m.openBatch}
              <span className="sr-only"> {batch.name}</span>
            </Link>,
          ])}
        />
        {canManage && !archived ? (
          <details className="rounded-md border border-slate-400 p-4">
            <summary className="min-h-11 cursor-pointer py-2 font-medium">
              {m.addBatch}
            </summary>
            <div className="mt-4 max-w-2xl">
              <BatchForm action={createBatchAction} courseId={course.id} />
            </div>
          </details>
        ) : null}
      </section>

      {canManage ? (
        <section
          aria-labelledby="status"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="status" className="text-lg font-semibold">
            {a.status}
          </h2>
          {archived ? null : (
            <p className="text-sm text-slate-700">{a.archiveNote}</p>
          )}
          <ArchiveForm
            archived={archived}
            archiveAction={archiveCourseAction}
            restoreAction={restoreCourseAction}
            idName="courseId"
            id={course.id}
          />
        </section>
      ) : null}
    </div>
  );
}
