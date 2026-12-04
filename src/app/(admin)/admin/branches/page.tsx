import Link from "next/link";
import { BranchForm } from "@/components/organisation/branch-form";
import { StatusBadge } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { listBranches } from "@/modules/organisation";
import { createBranchAction } from "./actions";

const m = messages.organisation;

export default async function BranchesPage() {
  const access = await requirePermission("branches.read");
  const canManage = can(access, "branches.manage") && hasAllBranches(access);
  const branches = await listBranches(getDb(), access, {
    includeArchived: true,
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.branchesTitle}</h1>
        <p className="text-slate-700">{m.branchesIntro}</p>
      </div>

      {!hasAllBranches(access) ? (
        <Alert variant="info">{m.limitedNote}</Alert>
      ) : null}

      <Table
        caption={m.branchesTitle}
        headers={[m.name, m.code, m.programsOffered, m.status, ""]}
        emptyTitle={m.noBranches}
        rows={branches.map((branch) => [
          <span key="n" className="font-medium">
            {branch.name}
          </span>,
          <span key="c" className="font-mono">
            {branch.code}
          </span>,
          branch.programs.length > 0
            ? branch.programs.map((p) => p.name).join(", ")
            : m.noPrograms,
          <StatusBadge key="s" archived={branch.archivedAt !== null} />,
          <Link
            key="o"
            href={`/admin/branches/${branch.id}`}
            className="inline-flex min-h-11 items-center underline"
          >
            {m.open}
            <span className="sr-only"> {branch.name}</span>
          </Link>,
        ])}
      />

      {canManage ? (
        <details className="rounded-md border border-slate-400 p-4">
          <summary className="min-h-11 cursor-pointer py-2 font-medium">
            {m.addBranch}
          </summary>
          <div className="mt-4 max-w-2xl">
            <BranchForm action={createBranchAction} />
          </div>
        </details>
      ) : null}
    </div>
  );
}
