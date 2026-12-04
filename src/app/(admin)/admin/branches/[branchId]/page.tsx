import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/organisation/action-form";
import { BranchForm } from "@/components/organisation/branch-form";
import { BranchPublicForm } from "@/components/public/admin-forms";
import { StatusBadge, modelLabel } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { getBranchPublicState } from "@/modules/public-site";
import { getBranch, listPrograms } from "@/modules/organisation";
import {
  archiveBranchAction,
  offerProgramAction,
  restoreBranchAction,
  updateBranchAction,
  withdrawProgramAction,
} from "../actions";
import { setBranchPublicAction } from "../../public-site/actions";

const m = messages.organisation;

export default async function BranchPage({
  params,
}: {
  params: Promise<{ branchId: string }>;
}) {
  const access = await requirePermission("branches.read");
  const { branchId } = await params;
  const db = getDb();
  // "Not found" and "not your branch" look the same, so nobody can learn which branches exist.
  const branch = await getBranch(db, access, branchId);
  if (!branch) notFound();

  const archived = branch.archivedAt !== null;
  const canManage = can(access, "branches.manage") && hasAllBranches(access);
  const offeredIds = new Set(branch.programs.map((p) => p.id));
  const offerable =
    canManage && !archived && can(access, "programs.read")
      ? (await listPrograms(db, access)).filter((p) => !offeredIds.has(p.id))
      : [];

  // Publishing is a separate permission from editing the branch's details, and is institute-wide.
  const canPublish =
    can(access, "public_site.manage") && hasAllBranches(access);
  const publicState =
    canPublish && !archived
      ? await getBranchPublicState(db, access, branchId)
      : null;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/branches"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.back}
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{branch.name}</h1>
        <StatusBadge archived={archived} />
      </div>

      {archived ? <Alert variant="warning">{m.archivedBanner}</Alert> : null}
      {!canManage ? <Alert variant="info">{m.readOnlyNote}</Alert> : null}

      {canManage && !archived ? (
        <section aria-labelledby="details" className="flex flex-col gap-3">
          <h2 id="details" className="text-lg font-semibold">
            {m.details}
          </h2>
          <BranchForm action={updateBranchAction} branch={{ ...branch }} />
        </section>
      ) : (
        <dl className="grid gap-2 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="font-medium">{m.code}</dt>
          <dd className="font-mono">{branch.code}</dd>
          <dt className="font-medium">{m.addressLine}</dt>
          <dd>{branch.addressLine ?? "—"}</dd>
          <dt className="font-medium">{m.city}</dt>
          <dd>{branch.city ?? "—"}</dd>
          <dt className="font-medium">{m.contactPhone}</dt>
          <dd>{branch.contactPhone ?? "—"}</dd>
          <dt className="font-medium">{m.contactEmail}</dt>
          <dd>{branch.contactEmail ?? "—"}</dd>
        </dl>
      )}

      {publicState ? (
        <section aria-labelledby="public-site" className="flex flex-col gap-3">
          <h2 id="public-site" className="text-lg font-semibold">
            {messages.publicSite.sectionHeading}
          </h2>
          <BranchPublicForm
            action={setBranchPublicAction}
            branchId={branch.id}
            listed={publicState.listed}
            contactApproved={publicState.contactApproved}
          />
        </section>
      ) : null}

      <section aria-labelledby="programs" className="flex flex-col gap-3">
        <h2 id="programs" className="text-lg font-semibold">
          {m.programsOffered}
        </h2>
        {branch.programs.length === 0 ? (
          <p className="text-slate-700">{m.noPrograms}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {branch.programs.map((program) => (
              <li
                key={program.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-300 p-3"
              >
                <span>
                  <span className="font-medium">{program.name}</span>{" "}
                  <span className="text-sm text-slate-700">
                    ({modelLabel(program.academicModel)})
                  </span>
                </span>
                {canManage && !archived ? (
                  <ActionForm
                    action={withdrawProgramAction}
                    submitLabel={m.withdraw}
                    pendingLabel={m.saving}
                    variant="secondary"
                    className="flex items-center gap-2"
                  >
                    <input type="hidden" name="branchId" value={branch.id} />
                    <input type="hidden" name="programId" value={program.id} />
                  </ActionForm>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {canManage && !archived ? (
          offerable.length > 0 ? (
            <ActionForm
              action={offerProgramAction}
              submitLabel={m.offerButton}
              pendingLabel={m.saving}
              className="flex flex-wrap items-end gap-3"
            >
              <input type="hidden" name="branchId" value={branch.id} />
              <div className="flex flex-col gap-1">
                <label htmlFor="programId" className="text-sm font-medium">
                  {m.offerProgram}
                </label>
                <select
                  id="programId"
                  name="programId"
                  required
                  defaultValue=""
                  className="min-h-11 rounded-md border border-slate-500 bg-white px-3 text-base"
                >
                  <option value="" disabled>
                    {m.chooseProgram}
                  </option>
                  {offerable.map((program) => (
                    <option key={program.id} value={program.id}>
                      {program.name} ({modelLabel(program.academicModel)})
                    </option>
                  ))}
                </select>
              </div>
            </ActionForm>
          ) : (
            <p className="text-sm text-slate-700">{m.allOffered}</p>
          )
        ) : null}
      </section>

      {canManage ? (
        <section
          aria-labelledby="status"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="status" className="text-lg font-semibold">
            {m.status}
          </h2>
          {archived ? null : (
            <p className="text-sm text-slate-700">{m.archiveBranchNote}</p>
          )}
          <ActionForm
            action={archived ? restoreBranchAction : archiveBranchAction}
            submitLabel={archived ? m.restore : m.archive}
            pendingLabel={m.saving}
            variant={archived ? "primary" : "danger"}
            className="flex items-center gap-2"
          >
            <input type="hidden" name="branchId" value={branch.id} />
          </ActionForm>
        </section>
      ) : null}
    </div>
  );
}
