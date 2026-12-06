import Link from "next/link";
import { ApplicationForm } from "@/components/admissions/application-form";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listSelectableBranchPrograms } from "@/modules/admissions/applications";
import { requirePermission } from "@/modules/identity-access/context";
import { hasAllBranches } from "@/modules/identity-access/policy";
import { createApplicationAction } from "../actions";

const m = messages.applications;

export default async function NewApplicationPage() {
  const access = await requirePermission("admissions.manage");
  const pairs = await listSelectableBranchPrograms(getDb(), access);
  const branches = [
    ...new Map(pairs.map((p) => [p.branchId, p.branchName])).entries(),
  ].map(([id, name]) => ({ id, name }));
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/admissions/applications"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.back}
      </Link>
      <h1 className="text-2xl font-semibold">{m.newTitle}</h1>
      <p className="text-slate-700">{m.newIntro}</p>
      {!hasAllBranches(access) ? (
        <Alert variant="info">{m.limitedNote}</Alert>
      ) : null}
      <ApplicationForm action={createApplicationAction} branches={branches} />
    </div>
  );
}
