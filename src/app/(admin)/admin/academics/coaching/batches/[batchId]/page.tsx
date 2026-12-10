import Link from "next/link";
import { notFound } from "next/navigation";
import { BatchForm } from "@/components/academics/coaching-forms";
import { ArchiveForm } from "@/components/academics/forms";
import { StatusBadge } from "@/components/organisation/badges";
import { TeacherAssignmentTable } from "@/components/staff/assignment-tables";
import { TeacherForm } from "@/components/staff/staff-forms";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  WEEKDAY_NAMES,
  formatSlotLines,
  getBatch,
  getBatchSeats,
  getCourse,
  listBatchRoster,
  listCourseSubjects,
} from "@/modules/academics-coaching";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  institutionToday,
  listTeachableStaff,
  listTeacherAssignments,
} from "@/modules/staff";
import {
  endTeacherAssignmentAction,
  assignTeacherAction,
} from "@/app/(admin)/admin/staff/assignment-actions";

import {
  archiveBatchAction,
  restoreBatchAction,
  updateBatchAction,
} from "../../actions";

const m = messages.coaching;
const a = messages.academics;
const st = messages.staff;

export default async function BatchPage({
  params,
}: {
  params: Promise<{ batchId: string }>;
}) {
  const access = await requirePermission("academics.read");
  const { batchId } = await params;
  const batch = await getBatch(getDb(), access, batchId);
  if (!batch) notFound();
  const archived = batch.archivedAt !== null;
  const canManage = can(access, "academics.manage");
  const canSeeStudents = can(access, "students.read");
  const tenant = await requireTenant();
  const seats = await getBatchSeats(getDb(), access, batch.id);
  const roster = canSeeStudents
    ? await listBatchRoster(getDb(), access, batch.id)
    : [];
  const db = getDb();
  const seesTeachers = can(access, "staff.read");
  const canAssign = seesTeachers && canManage;
  const course =
    canAssign && !archived ? await getCourse(db, access, batch.courseId) : null;
  const [teachers, today, teachable, subjects] = await Promise.all([
    seesTeachers
      ? listTeacherAssignments(db, access, { batchId: batch.id })
      : [],
    institutionToday(db, access.tenantId),
    course ? listTeachableStaff(db, access, course.branchProgramId) : [],
    course
      ? listCourseSubjects(db, access, course.id).then((rows) =>
          rows.filter((r) => r.archivedAt === null),
        )
      : [],
  ]);

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={`/admin/academics/coaching/courses/${batch.courseId}`}
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToCourse}
      </Link>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{batch.name}</h1>
          <StatusBadge archived={archived} />
        </div>
        <p className="text-slate-700">
          {batch.courseName} · {m.seats}: {batch.capacity ?? m.noLimit}
        </p>
      </div>
      {archived ? <Alert variant="warning">{a.archivedBanner}</Alert> : null}
      {!canManage ? <Alert variant="info">{a.readOnlyNote}</Alert> : null}

      <section aria-labelledby="seats-heading" className="flex flex-col gap-2">
        <h2 id="seats-heading" className="text-lg font-semibold">
          {m.seats}
        </h2>
        <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[14rem_1fr]">
          <dt className="font-medium">{m.seatsUsed}</dt>
          <dd>
            {seats.used}
            {seats.capacity !== null ? ` / ${seats.capacity}` : ""}
          </dd>
          <dt className="font-medium">{m.seatsFree}</dt>
          <dd>{seats.free ?? m.noLimit}</dd>
        </dl>
        {seats.capacity !== null && seats.used > seats.capacity ? (
          <Alert variant="warning">{m.seatsOverbooked}</Alert>
        ) : null}
      </section>

      <Table
        caption={m.timingsHeading}
        headers={[m.day, m.from, m.to, m.room]}
        emptyTitle={m.noTimings}
        rows={batch.slots.map((slot) => [
          WEEKDAY_NAMES[slot.weekday - 1],
          <span key="f" className="font-mono">
            {slot.startsAt}
          </span>,
          <span key="t" className="font-mono">
            {slot.endsAt}
          </span>,
          slot.room ?? "",
        ])}
      />

      <section
        aria-labelledby="roster-heading"
        className="flex flex-col gap-3 border-t border-slate-300 pt-4"
      >
        <h2 id="roster-heading" className="text-lg font-semibold">
          {m.rosterHeading}
        </h2>
        {!canSeeStudents ? (
          <Alert variant="info">{m.rosterNeedsStudents}</Alert>
        ) : (
          <Table
            caption={m.rosterHeading}
            headers={[
              m.rosterName,
              m.rosterAdmission,
              m.rosterSince,
              m.rosterStatus,
            ]}
            emptyTitle={m.rosterEmpty}
            rows={roster.map((row) => [
              <Link
                key="n"
                href={`/admin/students/${row.studentId}`}
                className="inline-flex min-h-11 items-center underline"
              >
                {row.studentName}
              </Link>,
              row.admissionNumber ?? "",
              formatDate(row.assignedAt, tenant.settings.timezone),
              row.enrollmentStatus === "active" ? "" : m.rosterNoSeat,
            ])}
          />
        )}
      </section>

      <section
        aria-labelledby="teachers-heading"
        className="flex flex-col gap-3 border-t border-slate-300 pt-4"
      >
        <h2 id="teachers-heading" className="text-lg font-semibold">
          {st.teachersHeading}
        </h2>
        {seesTeachers ? (
          <>
            <p className="text-slate-700">{st.teachersIntroBatch}</p>
            <TeacherAssignmentTable
              rows={teachers}
              show="teacher"
              {...(canAssign ? { endAction: endTeacherAssignmentAction } : {})}
            />
            {canAssign && !archived ? (
              <section
                aria-labelledby="add-teacher-heading"
                className="flex flex-col gap-3"
              >
                <h3 id="add-teacher-heading" className="font-semibold">
                  {st.addTeacher}
                </h3>
                {teachable.length === 0 ? (
                  <Alert variant="info">{st.noTeachableStaff}</Alert>
                ) : subjects.length === 0 ? (
                  <Alert variant="info">{st.noCourseSubjects}</Alert>
                ) : (
                  <TeacherForm
                    action={assignTeacherAction}
                    group={{ batchId: batch.id }}
                    staff={teachable.map((t) => ({
                      value: t.id,
                      label: t.fullName,
                    }))}
                    subjects={subjects.map((s) => ({
                      value: s.subjectId,
                      label: s.name,
                    }))}
                    today={today}
                  />
                )}
              </section>
            ) : null}
          </>
        ) : (
          <Alert variant="info">{st.teachersNeedPermission}</Alert>
        )}
      </section>

      {canManage && !archived ? (
        <div className="max-w-2xl">
          <BatchForm
            action={updateBatchAction}
            batchId={batch.id}
            current={{
              name: batch.name,
              capacity: batch.capacity,
              slots: formatSlotLines(batch.slots),
            }}
          />
        </div>
      ) : null}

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
            archiveAction={archiveBatchAction}
            restoreAction={restoreBatchAction}
            idName="batchId"
            id={batch.id}
          />
        </section>
      ) : null}
    </div>
  );
}
