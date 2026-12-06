import Link from "next/link";
import { notFound } from "next/navigation";
import { ArchiveForm, YearForm } from "@/components/academics/forms";
import { StatusBadge } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getAcademicYear } from "@/modules/academics-school";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import {
  archiveYearAction,
  restoreYearAction,
  updateYearAction,
} from "../../actions";

const m = messages.academics;

export default async function YearPage({
  params,
}: {
  params: Promise<{ yearId: string }>;
}) {
  const access = await requirePermission("academics.read");
  const { yearId } = await params;
  const year = await getAcademicYear(getDb(), access, yearId);
  if (!year) notFound();
  const archived = year.archivedAt !== null;
  const canManage = can(access, "academics.manage") && hasAllBranches(access);

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/academics"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToAcademics}
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{year.name}</h1>
        <StatusBadge archived={archived} />
      </div>
      {archived ? <Alert variant="warning">{m.archivedBanner}</Alert> : null}
      {!canManage ? <Alert variant="info">{m.yearsAllBranches}</Alert> : null}

      {canManage && !archived ? (
        <YearForm action={updateYearAction} year={{ ...year }} />
      ) : (
        <dl className="grid gap-2 sm:grid-cols-[10rem_1fr]">
          <dt className="font-medium">{m.yearStarts}</dt>
          <dd className="font-mono">{year.startsOn}</dd>
          <dt className="font-medium">{m.yearEnds}</dt>
          <dd className="font-mono">{year.endsOn}</dd>
        </dl>
      )}

      {canManage ? (
        <section
          aria-labelledby="status"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="status" className="text-lg font-semibold">
            {m.status}
          </h2>
          {archived ? null : (
            <p className="text-sm text-slate-700">{m.archiveNote}</p>
          )}
          <ArchiveForm
            archived={archived}
            archiveAction={archiveYearAction}
            restoreAction={restoreYearAction}
            idName="yearId"
            id={year.id}
          />
        </section>
      ) : null}
    </div>
  );
}
