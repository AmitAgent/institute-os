import Link from "next/link";
import { notFound } from "next/navigation";
import { ArchiveForm } from "@/components/academics/forms";
import { FeeHeadForm } from "@/components/finance/fee-forms";
import { StatusBadge } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getFeeHead } from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import {
  archiveFeeHeadAction,
  renameFeeHeadAction,
  restoreFeeHeadAction,
} from "../../actions";

const m = messages.fees;

export default async function FeeHeadPage({
  params,
}: {
  params: Promise<{ headId: string }>;
}) {
  const access = await requirePermission("fees.read");
  const { headId } = await params;
  const head = await getFeeHead(getDb(), access, headId);
  if (!head) notFound();
  const archived = head.archivedAt !== null;
  const canConfigure = can(access, "fees.configure") && hasAllBranches(access);

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <Link
        href="/admin/fees"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToFees}
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{head.name}</h1>
        <StatusBadge archived={archived} />
      </div>
      {!canConfigure ? <Alert variant="info">{m.readOnlyNote}</Alert> : null}
      {canConfigure && !archived ? (
        <FeeHeadForm
          action={renameFeeHeadAction}
          feeHeadId={head.id}
          name={head.name}
        />
      ) : null}
      {canConfigure ? (
        <ArchiveForm
          archived={archived}
          archiveAction={archiveFeeHeadAction}
          restoreAction={restoreFeeHeadAction}
          idName="feeHeadId"
          id={head.id}
        />
      ) : null}
    </div>
  );
}
