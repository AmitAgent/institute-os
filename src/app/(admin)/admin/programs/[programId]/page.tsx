import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/organisation/action-form";
import { ProgramForm } from "@/components/organisation/program-form";
import { ProgramPublicForm } from "@/components/public/admin-forms";
import { StatusBadge, modelLabel } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { getProgram } from "@/modules/organisation";
import {
  MAX_PROGRAM_SUMMARY,
  getProgramPublicState,
} from "@/modules/public-site";
import {
  archiveProgramAction,
  restoreProgramAction,
  updateProgramAction,
} from "../actions";
import { setProgramPublicAction } from "../../public-site/actions";

const m = messages.organisation;

export default async function ProgramPage({
  params,
}: {
  params: Promise<{ programId: string }>;
}) {
  const access = await requirePermission("programs.read");
  const { programId } = await params;
  const program = await getProgram(getDb(), access, programId);
  if (!program) notFound();

  const archived = program.archivedAt !== null;
  const canManage = can(access, "programs.manage") && hasAllBranches(access);

  const canPublish =
    can(access, "public_site.manage") && hasAllBranches(access);
  const publicState =
    canPublish && !archived
      ? await getProgramPublicState(getDb(), access, programId)
      : null;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/programs", label: m.back }}
        title={program.name}
        badge={<StatusBadge archived={archived} />}
      />

      {archived ? <Alert variant="warning">{m.archivedBanner}</Alert> : null}
      {!canManage ? <Alert variant="info">{m.readOnlyNote}</Alert> : null}

      {canManage && !archived ? (
        <ProgramForm action={updateProgramAction} program={{ ...program }} />
      ) : (
        <dl className="grid gap-2 text-sm sm:grid-cols-[10rem_1fr]">
          <dt className="font-medium">{m.code}</dt>
          <dd className="num">{program.code}</dd>
          <dt className="font-medium">{m.academicModel}</dt>
          <dd>{modelLabel(program.academicModel)}</dd>
          <dt className="font-medium">{m.description}</dt>
          <dd>{program.description ?? "—"}</dd>
        </dl>
      )}

      {publicState ? (
        <section aria-labelledby="public-site" className="flex flex-col gap-3">
          <h2 id="public-site" className="text-lg font-semibold">
            {messages.publicSite.sectionHeading}
          </h2>
          <ProgramPublicForm
            action={setProgramPublicAction}
            programId={program.id}
            listed={publicState.listed}
            summary={publicState.summary}
            maxSummary={MAX_PROGRAM_SUMMARY}
          />
        </section>
      ) : null}

      <section aria-labelledby="branches" className="flex flex-col gap-3">
        <h2 id="branches" className="text-lg font-semibold">
          {m.branchesOffering}
        </h2>
        {program.branches.length === 0 ? (
          <p className="text-ink-muted">{m.noBranches}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {program.branches.map((branch) => (
              <li key={branch.id}>
                <Link
                  href={`/admin/branches/${branch.id}`}
                  className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                >
                  {branch.name}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {canManage ? (
        <section
          aria-labelledby="status"
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          <h2 id="status" className="text-lg font-semibold">
            {m.status}
          </h2>
          {archived ? null : (
            <p className="text-sm text-ink-muted">{m.archiveProgramNote}</p>
          )}
          <ActionForm
            action={archived ? restoreProgramAction : archiveProgramAction}
            submitLabel={archived ? m.restore : m.archive}
            pendingLabel={m.saving}
            variant={archived ? "primary" : "danger"}
            className="flex items-center gap-2"
          >
            <input type="hidden" name="programId" value={program.id} />
          </ActionForm>
        </section>
      ) : null}
    </div>
  );
}
