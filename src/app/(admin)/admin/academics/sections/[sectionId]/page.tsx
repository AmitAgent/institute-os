import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArchiveForm, NameForm } from "@/components/academics/forms";
import { StatusBadge } from "@/components/organisation/badges";
import { TeacherAssignmentTable } from "@/components/staff/assignment-tables";
import { TeacherForm } from "@/components/staff/staff-forms";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  getSchoolSection,
  listSectionRoster,
  listSubjectsForClass,
} from "@/modules/academics-school";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  institutionToday,
  listTeachableStaff,
  listTeacherAssignments,
  sectionRoleOptions,
} from "@/modules/staff";
import {
  endTeacherAssignmentAction,
  assignTeacherAction,
} from "@/app/(admin)/admin/staff/assignment-actions";

import {
  archiveSectionAction,
  renameSectionAction,
  restoreSectionAction,
} from "../../actions";

const m = messages.academics;
const st = messages.staff;

export default async function SectionPage({
  params,
}: {
  params: Promise<{ sectionId: string }>;
}) {
  const access = await requirePermission("academics.read");
  const { sectionId } = await params;
  const db = getDb();
  const section = await getSchoolSection(db, access, sectionId);
  if (!section) notFound();

  const archived = section.archivedAt !== null;
  const canManage = can(access, "academics.manage");
  const canSeeStudents = can(access, "students.read");
  const roster = canSeeStudents
    ? await listSectionRoster(db, access, section.id)
    : [];
  const seesTeachers = can(access, "staff.read");
  const canAssign = seesTeachers && canManage;
  const [teachers, today, teachable, subjects] = await Promise.all([
    seesTeachers
      ? listTeacherAssignments(db, access, { sectionId: section.id })
      : [],
    institutionToday(db, access.tenantId),
    canAssign && !archived
      ? listTeachableStaff(db, access, section.branchProgramId)
      : [],
    canAssign && !archived
      ? listSubjectsForClass(db, access, section.classId)
      : [],
  ]);

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageHeader
        back={{
          href: `/admin/academics/classes/${section.classId}?year=${section.academicYearId}`,
          label: m.backToClass,
        }}
        title={
          <>
            {section.className} · {section.name}
          </>
        }
        badge={<StatusBadge archived={archived} />}
        description={
          <>
            {section.academicYearName} · {section.programName} ·{" "}
            {section.branchName}
          </>
        }
      />
      {archived ? <Alert variant="warning">{m.archivedBanner}</Alert> : null}
      {!canManage ? <Alert variant="info">{m.readOnlyNote}</Alert> : null}

      {canManage && !archived ? (
        <section aria-labelledby="details" className="max-w-xl">
          <NameForm
            action={renameSectionAction}
            hidden={{ sectionId: section.id }}
            nameLabel={m.sectionName}
            nameHint={m.sectionNameHint}
            submitLabel={m.saveSection}
            current={{ name: section.name }}
            showOrder={false}
          />
        </section>
      ) : null}

      <section aria-labelledby="roster" className="flex flex-col gap-3">
        <h2 id="roster" className="text-lg font-semibold">
          {m.rosterHeading}
        </h2>
        {canSeeStudents ? (
          <>
            <p className="text-ink-muted">
              {m.rosterIntro}{" "}
              {m.rosterCount.replace("{count}", String(roster.length))}
            </p>
            <Table
              caption={m.rosterHeading}
              headers={[m.studentName, m.admissionNumber, ""]}
              emptyTitle={m.rosterEmpty}
              rows={roster.map((entry) => [
                <span key="n" className="font-medium">
                  {entry.fullName}
                </span>,
                entry.admissionNumber ?? "—",
                <Link
                  key="o"
                  href={`/admin/students/${entry.studentId}`}
                  className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                >
                  {m.open}
                  <span className="sr-only"> {entry.fullName}</span>
                </Link>,
              ])}
            />
          </>
        ) : (
          <Alert variant="info">{m.rosterNeedsPermission}</Alert>
        )}
        {canSeeStudents && can(access, "enrollments.manage") ? (
          <Link
            href={`/admin/academics/sections/${section.id}/promote`}
            className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
          >
            {m.promotion.title}
          </Link>
        ) : null}
      </section>

      <section
        aria-labelledby="teachers-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="teachers-heading" className="text-lg font-semibold">
          {st.teachersHeading}
        </h2>
        {seesTeachers ? (
          <>
            <p className="text-ink-muted">{st.teachersIntroSection}</p>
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
                ) : (
                  <TeacherForm
                    action={assignTeacherAction}
                    group={{ sectionId: section.id }}
                    staff={teachable.map((t) => ({
                      value: t.id,
                      label: t.fullName,
                    }))}
                    subjects={subjects.map((s) => ({
                      value: s.id,
                      label: s.name,
                    }))}
                    roles={sectionRoleOptions}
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

      {canManage ? (
        <section
          aria-labelledby="status"
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          <h2 id="status" className="text-lg font-semibold">
            {m.status}
          </h2>
          {archived ? null : (
            <p className="text-sm text-ink-muted">{m.archiveNote}</p>
          )}
          <ArchiveForm
            archived={archived}
            archiveAction={archiveSectionAction}
            restoreAction={restoreSectionAction}
            idName="sectionId"
            id={section.id}
          />
        </section>
      ) : null}
    </div>
  );
}
