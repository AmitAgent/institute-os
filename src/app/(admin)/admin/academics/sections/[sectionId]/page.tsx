import Link from "next/link";
import { notFound } from "next/navigation";
import { ArchiveForm, NameForm } from "@/components/academics/forms";
import { StatusBadge } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  getSchoolSection,
  listSectionRoster,
} from "@/modules/academics-school";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  archiveSectionAction,
  renameSectionAction,
  restoreSectionAction,
} from "../../actions";

const m = messages.academics;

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

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <Link
        href={`/admin/academics/classes/${section.classId}?year=${section.academicYearId}`}
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToClass}
      </Link>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">
            {section.className} · {section.name}
          </h1>
          <StatusBadge archived={archived} />
        </div>
        <p className="text-slate-700">
          {section.academicYearName} · {section.programName} ·{" "}
          {section.branchName}
        </p>
      </div>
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
            <p className="text-slate-700">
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
                  className="inline-flex min-h-11 items-center underline"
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
      </section>

      {canManage ? (
        <section
          aria-labelledby="status"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="status" className="text-lg font-semibold">
            {m.status}
          </h2>
          {archived ? null : (
            <p className="text-sm text-slate-700">{m.archiveNote}</p>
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
