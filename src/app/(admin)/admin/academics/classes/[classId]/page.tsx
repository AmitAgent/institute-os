import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArchiveForm,
  ClassSubjectsForm,
  CopySectionsForm,
  NameForm,
} from "@/components/academics/forms";
import { StatusBadge } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  countStudentsBySection,
  getCurrentAcademicYear,
  getSchoolClass,
  listAcademicYears,
  listClassSubjectIds,
  listSchoolSections,
  listSubjects,
} from "@/modules/academics-school";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  archiveClassAction,
  copySectionsAction,
  createSectionAction,
  restoreClassAction,
  setClassSubjectsAction,
  updateClassAction,
} from "../../actions";

const m = messages.academics;

export default async function ClassPage({
  params,
  searchParams,
}: {
  params: Promise<{ classId: string }>;
  searchParams: Promise<{ year?: string }>;
}) {
  const access = await requirePermission("academics.read");
  const { classId } = await params;
  const { year: requestedYear } = await searchParams;
  const db = getDb();
  const klass = await getSchoolClass(db, access, classId);
  if (!klass) notFound();

  const archived = klass.archivedAt !== null;
  const canManage = can(access, "academics.manage");
  const [years, current] = await Promise.all([
    listAcademicYears(db, access, { includeArchived: true }),
    getCurrentAcademicYear(db, access),
  ]);
  // The year asked for, else the current one, else the newest. An unknown id falls back the same way.
  const selected =
    years.find((year) => year.id === requestedYear) ??
    years.find((year) => year.id === current?.id) ??
    years[0];
  const sections = selected
    ? await listSchoolSections(db, access, {
        classId: klass.id,
        academicYearId: selected.id,
        includeArchived: true,
      })
    : [];
  const counts = await countStudentsBySection(
    db,
    access,
    sections.map((section) => section.id),
  );
  const canAddSection =
    canManage && !archived && selected && selected.archivedAt === null;
  const [allSubjects, chosenSubjects] = await Promise.all([
    listSubjects(db, access, { branchProgramId: klass.branchProgramId }),
    listClassSubjectIds(db, access, klass.id),
  ]);
  const copySources = years.filter((year) => year.id !== selected?.id);

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <PageHeader
        back={{ href: "/admin/academics/classes", label: m.backToClasses }}
        title={klass.name}
        badge={<StatusBadge archived={archived} />}
        description={
          <>
            {klass.programName} · {klass.branchName}
          </>
        }
      />
      {archived ? <Alert variant="warning">{m.archivedBanner}</Alert> : null}
      {!canManage ? <Alert variant="info">{m.readOnlyNote}</Alert> : null}

      {canManage && !archived ? (
        <section aria-labelledby="details" className="max-w-2xl">
          <NameForm
            action={updateClassAction}
            hidden={{ classId: klass.id }}
            nameLabel={m.className}
            submitLabel={m.saveClass}
            current={{ name: klass.name, sortOrder: klass.sortOrder }}
          />
        </section>
      ) : null}

      {canManage && !archived && allSubjects.length ? (
        <section
          aria-labelledby="class-subjects"
          className="flex flex-col gap-3"
        >
          <h2 id="class-subjects" className="text-lg font-semibold">
            {m.classSubjectsHeading}
          </h2>
          <p className="text-ink-muted">{m.classSubjectsIntro}</p>
          <ClassSubjectsForm
            action={setClassSubjectsAction}
            classId={klass.id}
            subjects={allSubjects.map((s) => ({ value: s.id, label: s.name }))}
            chosen={chosenSubjects}
          />
        </section>
      ) : null}

      <section aria-labelledby="sections" className="flex flex-col gap-3">
        <h2 id="sections" className="text-lg font-semibold">
          {m.sectionsHeading}
        </h2>
        <p className="text-ink-muted">{m.sectionsIntro}</p>
        {years.length === 0 ? (
          <Alert variant="info">{m.noYearsForSections}</Alert>
        ) : (
          <>
            <form method="get" className="flex flex-wrap items-end gap-2">
              <div className="flex flex-col gap-1">
                <label htmlFor="year" className="text-sm font-medium text-ink">
                  {m.chooseYear}
                </label>
                <select
                  id="year"
                  name="year"
                  defaultValue={selected?.id}
                  className="min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base text-ink"
                >
                  {years.map((year) => (
                    <option key={year.id} value={year.id}>
                      {year.name}
                      {year.archivedAt ? ` (${m.archived})` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" className={buttonClass("secondary")}>
                {m.showYear}
              </button>
            </form>
            <Table
              caption={`${m.sectionsHeading} ${selected?.name ?? ""}`}
              headers={[m.sectionName, m.students, m.status, ""]}
              emptyTitle={m.noSections}
              rows={sections.map((section) => [
                <span key="n" className="font-medium">
                  {section.name}
                </span>,
                counts.get(section.id) ?? 0,
                <StatusBadge key="s" archived={section.archivedAt !== null} />,
                <Link
                  key="o"
                  href={`/admin/academics/sections/${section.id}`}
                  className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                >
                  {m.open}
                  <span className="sr-only"> {section.name}</span>
                </Link>,
              ])}
            />
          </>
        )}

        {canAddSection && selected ? (
          <details className="rounded-card border border-line bg-surface p-card shadow-card">
            <summary className="min-h-11 cursor-pointer py-2 font-medium">
              {m.addSection} ({selected.name})
            </summary>
            <div className="mt-4 max-w-xl">
              <NameForm
                action={createSectionAction}
                hidden={{ classId: klass.id, academicYearId: selected.id }}
                nameLabel={m.sectionName}
                nameHint={m.sectionNameHint}
                submitLabel={m.createSection}
                showOrder={false}
              />
            </div>
          </details>
        ) : null}

        {canManage && selected && selected.archivedAt === null ? (
          <details className="rounded-card border border-line bg-surface p-card shadow-card">
            <summary className="min-h-11 cursor-pointer py-2 font-medium">
              {m.copyHeading}
            </summary>
            <div className="mt-4 flex flex-col gap-3">
              <p className="max-w-2xl text-ink-muted">{m.copyIntro}</p>
              {copySources.length === 0 ? (
                <p>{m.copyNothingElse}</p>
              ) : (
                <CopySectionsForm
                  action={copySectionsAction}
                  toYearId={selected.id}
                  years={copySources.map((year) => ({
                    value: year.id,
                    label: year.name,
                  }))}
                />
              )}
            </div>
          </details>
        ) : null}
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
            archiveAction={archiveClassAction}
            restoreAction={restoreClassAction}
            idName="classId"
            id={klass.id}
          />
        </section>
      ) : null}
    </div>
  );
}
