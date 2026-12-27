import { PageHeader } from "@/components/ui/page-header";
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
      <PageHeader
        back={{ href: "/admin/admissions/applications", label: m.back }}
        title={m.newTitle}
        description={m.newIntro}
      />
      {!hasAllBranches(access) ? (
        <Alert variant="info">{m.limitedNote}</Alert>
      ) : null}
      <ApplicationForm action={createApplicationAction} branches={branches} />
    </div>
  );
}
