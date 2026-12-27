import { PageHeader } from "@/components/ui/page-header";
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
      <PageHeader title={m.branchesTitle} description={m.branchesIntro} />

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
          <span key="c" className="num">
            {branch.code}
          </span>,
          branch.programs.length > 0
            ? branch.programs.map((p) => p.name).join(", ")
            : m.noPrograms,
          <StatusBadge key="s" archived={branch.archivedAt !== null} />,
          <Link
            key="o"
            href={`/admin/branches/${branch.id}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {m.open}
            <span className="sr-only"> {branch.name}</span>
          </Link>,
        ])}
      />

      {canManage ? (
        <details className="rounded-card border border-line bg-surface p-card shadow-card">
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
