import { PageHeader } from "@/components/ui/page-header";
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
      <PageHeader
        back={{ href: "/admin/academics", label: m.backToAcademics }}
        title={year.name}
        badge={<StatusBadge archived={archived} />}
      />
      {archived ? <Alert variant="warning">{m.archivedBanner}</Alert> : null}
      {!canManage ? <Alert variant="info">{m.yearsAllBranches}</Alert> : null}

      {canManage && !archived ? (
        <YearForm action={updateYearAction} year={{ ...year }} />
      ) : (
        <dl className="grid gap-2 sm:grid-cols-[10rem_1fr]">
          <dt className="font-medium">{m.yearStarts}</dt>
          <dd className="num">{year.startsOn}</dd>
          <dt className="font-medium">{m.yearEnds}</dt>
          <dd className="num">{year.endsOn}</dd>
        </dl>
      )}

      {canManage ? (
        <section
          aria-labelledby="status"
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          <h2 id="status" className="text-lg font-semibold">
            {m.status}
          </h2>
          {archived ? null : (
            <p className="text-sm text-ink-muted">{m.archiveNote}</p>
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
