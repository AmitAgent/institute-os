import Link from "next/link";
import { NameForm } from "@/components/academics/forms";
import { StatusBadge } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listPairOptions, listSchoolClasses } from "@/modules/academics-school";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { createClassAction } from "../actions";

const m = messages.academics;

export default async function ClassesPage() {
  const access = await requirePermission("academics.read");
  const db = getDb();
  const canManage = can(access, "academics.manage");
  const [classes, pairs] = await Promise.all([
    listSchoolClasses(db, access, { includeArchived: true }),
    canManage ? listPairOptions(db, access, { schoolOnly: true }) : [],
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
        <h1 className="text-2xl font-semibold">{m.classesHeading}</h1>
        <p className="max-w-3xl text-slate-700">{m.classesIntro}</p>
      </div>
      {!hasAllBranches(access) ? (
        <Alert variant="info">{m.limitedNote}</Alert>
      ) : null}
      <Table
        caption={m.classesHeading}
        headers={[m.className, m.program, m.sortOrder, m.status, ""]}
        emptyTitle={m.noClasses}
        rows={classes.map((klass) => [
          <span key="n" className="font-medium">
            {klass.name}
          </span>,
          `${klass.programName} · ${klass.branchName}`,
          klass.sortOrder,
          <StatusBadge key="s" archived={klass.archivedAt !== null} />,
          <Link
            key="o"
            href={`/admin/academics/classes/${klass.id}`}
            className="inline-flex min-h-11 items-center underline"
          >
            {m.open}
            <span className="sr-only"> {klass.name}</span>
          </Link>,
        ])}
      />
      {canManage ? (
        pairs.length === 0 ? (
          <Alert variant="info">{m.noSchoolPairs}</Alert>
        ) : (
          <details className="rounded-md border border-slate-400 p-4">
            <summary className="min-h-11 cursor-pointer py-2 font-medium">
              {m.addClass}
            </summary>
            <div className="mt-4 max-w-2xl">
              <NameForm
                action={createClassAction}
                nameLabel={m.className}
                submitLabel={m.createClass}
                pairs={pairs.map((pair) => ({
                  value: pair.id,
                  label: `${pair.programName} · ${pair.branchName}`,
                }))}
              />
            </div>
          </details>
        )
      ) : null}
    </div>
  );
}
