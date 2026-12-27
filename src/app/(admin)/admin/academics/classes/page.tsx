import { PageHeader } from "@/components/ui/page-header";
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
      <PageHeader
        back={{ href: "/admin/academics", label: m.backToAcademics }}
        title={m.classesHeading}
        description={m.classesIntro}
      />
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
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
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
          <details className="rounded-card border border-line bg-surface p-card shadow-card">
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
