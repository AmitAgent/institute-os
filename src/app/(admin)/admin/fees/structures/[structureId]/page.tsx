import Link from "next/link";
import { notFound } from "next/navigation";
import { ArchiveForm } from "@/components/academics/forms";
import { FeeTermsForm } from "@/components/finance/fee-forms";
import { StatusBadge } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  describeAppliesTo,
  describeSchedule,
  formatPaise,
  getFeeStructure,
  paiseToInput,
  scheduleKindOptions,
} from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { activePolicy } from "@/modules/tasks-approvals/policies";
import { listApprovals } from "@/modules/tasks-approvals/approvals";
import { canOnResource } from "@/modules/identity-access/policy";
import { proposeFeeChangeAction } from "../../../approvals/actions";
import {
  archiveFeeStructureAction,
  restoreFeeStructureAction,
  updateFeeStructureAction,
} from "../../actions";

const m = messages.fees;

export default async function FeeStructurePage({
  params,
}: {
  params: Promise<{ structureId: string }>;
}) {
  const access = await requirePermission("fees.read");
  const { structureId } = await params;
  const row = await getFeeStructure(getDb(), access, structureId);
  if (!row) notFound();
  const archived = row.archivedAt !== null;
  const canConfigure = can(access, "fees.configure");
  // Phase 27B: with an approval policy, changes are requested; proposers (or a grant on this fee) may ask too.
  const policy = await activePolicy(
    getDb(),
    access.tenantId,
    "fee_structure.update",
  );
  const canPropose =
    policy !== null &&
    !canConfigure &&
    canOnResource(access, "fees.propose", "fee_structure", row.id);
  const pendingRequest = policy
    ? (
        await listApprovals(getDb(), access, {
          status: "pending",
          resourceId: row.id,
        })
      ).length > 0
    : false;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/fees"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToFees}
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{row.name}</h1>
        <StatusBadge archived={archived} />
      </div>
      {!canConfigure && !canPropose ? (
        <Alert variant="info">{m.readOnlyNote}</Alert>
      ) : null}
      {pendingRequest ? (
        <Alert variant="info">
          {messages.approvals.pendingOnStructure}{" "}
          <Link href="/admin/approvals" className="underline">
            {messages.approvals.viewRequests}
          </Link>
        </Alert>
      ) : null}

      <section
        aria-labelledby="details-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="details-heading" className="text-lg font-semibold">
          {m.detailsHeading}
        </h2>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
          <dt className="font-medium">{m.colPair}</dt>
          <dd>
            {row.branchName} · {row.programName}
          </dd>
          <dt className="font-medium">{m.colHead}</dt>
          <dd>{row.feeHeadName}</dd>
          <dt className="font-medium">{m.colAppliesTo}</dt>
          <dd>{describeAppliesTo(row)}</dd>
          <dt className="font-medium">{m.colAmount}</dt>
          <dd className="font-mono">{formatPaise(row.amountPaise)}</dd>
          <dt className="font-medium">{m.colSchedule}</dt>
          <dd>
            {describeSchedule(row.scheduleKind, row.intervalMonths, row.dueDay)}
          </dd>
        </dl>
      </section>

      {(canConfigure || canPropose) && !archived ? (
        <section
          aria-labelledby="edit-heading"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="edit-heading" className="text-lg font-semibold">
            {m.saveStructure}
          </h2>
          <p className="text-sm text-slate-700">{m.termsNote}</p>
          <FeeTermsForm
            action={
              canConfigure ? updateFeeStructureAction : proposeFeeChangeAction
            }
            needsApproval={policy !== null}
            structureId={row.id}
            scheduleKinds={scheduleKindOptions}
            current={{
              name: row.name,
              amount: paiseToInput(row.amountPaise),
              scheduleKind: row.scheduleKind,
              intervalMonths: row.intervalMonths?.toString() ?? "",
              dueDay: row.dueDay?.toString() ?? "",
            }}
          />
        </section>
      ) : null}

      {canConfigure ? (
        <section className="border-t border-slate-300 pt-4">
          <ArchiveForm
            archived={archived}
            archiveAction={archiveFeeStructureAction}
            restoreAction={restoreFeeStructureAction}
            idName="structureId"
            id={row.id}
          />
        </section>
      ) : null}
    </div>
  );
}
