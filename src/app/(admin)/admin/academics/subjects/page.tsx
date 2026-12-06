import Link from "next/link";
import { NameForm } from "@/components/academics/forms";
import { StatusBadge } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listPairOptions, listSubjects } from "@/modules/academics-school";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { createSubjectAction } from "../actions";

const m = messages.academics;

export default async function SubjectsPage() {
  const access = await requirePermission("academics.read");
  const db = getDb();
  const canManage = can(access, "academics.manage");
  const [subjects, pairs] = await Promise.all([
    listSubjects(db, access, { includeArchived: true }),
    canManage ? listPairOptions(db, access) : [],
  ]);

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/admin/academics"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToAcademics}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.subjectsHeading}</h1>
        <p className="max-w-3xl text-slate-700">{m.subjectsIntro}</p>
      </div>
      {!hasAllBranches(access) ? (
        <Alert variant="info">{m.limitedNote}</Alert>
      ) : null}
      <Table
        caption={m.subjectsHeading}
        headers={[m.subjectName, m.program, m.sortOrder, m.status, ""]}
        emptyTitle={m.noSubjects}
        rows={subjects.map((subject) => [
          <span key="n" className="font-medium">
            {subject.name}
          </span>,
          `${subject.programName} · ${subject.branchName}`,
          subject.sortOrder,
          <StatusBadge key="s" archived={subject.archivedAt !== null} />,
          <Link
            key="o"
            href={`/admin/academics/subjects/${subject.id}`}
            className="inline-flex min-h-11 items-center underline"
          >
            {m.open}
            <span className="sr-only"> {subject.name}</span>
          </Link>,
        ])}
      />
      {canManage && pairs.length > 0 ? (
        <details className="rounded-md border border-slate-400 p-4">
          <summary className="min-h-11 cursor-pointer py-2 font-medium">
            {m.addSubject}
          </summary>
          <div className="mt-4 max-w-2xl">
            <NameForm
              action={createSubjectAction}
              nameLabel={m.subjectName}
              submitLabel={m.createSubject}
              pairs={pairs.map((pair) => ({
                value: pair.id,
                label: `${pair.programName} · ${pair.branchName}`,
              }))}
            />
          </div>
        </details>
      ) : null}
    </div>
  );
}
