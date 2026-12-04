import Link from "next/link";
import { ProgramForm } from "@/components/organisation/program-form";
import { StatusBadge, modelLabel } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { listPrograms } from "@/modules/organisation";
import { createProgramAction } from "./actions";

const m = messages.organisation;

export default async function ProgramsPage() {
  const access = await requirePermission("programs.read");
  const canManage = can(access, "programs.manage") && hasAllBranches(access);
  const programs = await listPrograms(getDb(), access, {
    includeArchived: true,
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.programsTitle}</h1>
        <p className="text-slate-700">{m.programsIntro}</p>
      </div>

      {!hasAllBranches(access) ? (
        <Alert variant="info">{m.limitedNote}</Alert>
      ) : null}

      <Table
        caption={m.programsTitle}
        headers={[
          m.name,
          m.code,
          m.academicModel,
          m.branchesOffering,
          m.status,
          "",
        ]}
        emptyTitle={m.noPrograms}
        rows={programs.map((program) => [
          <span key="n" className="font-medium">
            {program.name}
          </span>,
          <span key="c" className="font-mono">
            {program.code}
          </span>,
          modelLabel(program.academicModel),
          program.branches.length > 0
            ? program.branches.map((b) => b.name).join(", ")
            : m.noBranches,
          <StatusBadge key="s" archived={program.archivedAt !== null} />,
          <Link
            key="o"
            href={`/admin/programs/${program.id}`}
            className="inline-flex min-h-11 items-center underline"
          >
            {m.open}
            <span className="sr-only"> {program.name}</span>
          </Link>,
        ])}
      />

      {canManage ? (
        <details className="rounded-md border border-slate-400 p-4">
          <summary className="min-h-11 cursor-pointer py-2 font-medium">
            {m.addProgram}
          </summary>
          <div className="mt-4 max-w-2xl">
            <ProgramForm action={createProgramAction} />
          </div>
        </details>
      ) : null}
    </div>
  );
}
