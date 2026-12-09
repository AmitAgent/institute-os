import Link from "next/link";
import { notFound } from "next/navigation";
import { BatchForm } from "@/components/academics/coaching-forms";
import { ArchiveForm } from "@/components/academics/forms";
import { StatusBadge } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  WEEKDAY_NAMES,
  formatSlotLines,
  getBatch,
} from "@/modules/academics-coaching";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  archiveBatchAction,
  restoreBatchAction,
  updateBatchAction,
} from "../../actions";

const m = messages.coaching;
const a = messages.academics;

export default async function BatchPage({
  params,
}: {
  params: Promise<{ batchId: string }>;
}) {
  const access = await requirePermission("academics.read");
  const { batchId } = await params;
  const batch = await getBatch(getDb(), access, batchId);
  if (!batch) notFound();
  const archived = batch.archivedAt !== null;
  const canManage = can(access, "academics.manage");

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={`/admin/academics/coaching/courses/${batch.courseId}`}
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToCourse}
      </Link>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{batch.name}</h1>
          <StatusBadge archived={archived} />
        </div>
        <p className="text-slate-700">
          {batch.courseName} · {m.seats}: {batch.capacity ?? m.noLimit}
        </p>
      </div>
      {archived ? <Alert variant="warning">{a.archivedBanner}</Alert> : null}
      {!canManage ? <Alert variant="info">{a.readOnlyNote}</Alert> : null}

      <Table
        caption={m.timingsHeading}
        headers={[m.day, m.from, m.to, m.room]}
        emptyTitle={m.noTimings}
        rows={batch.slots.map((slot) => [
          WEEKDAY_NAMES[slot.weekday - 1],
          <span key="f" className="font-mono">
            {slot.startsAt}
          </span>,
          <span key="t" className="font-mono">
            {slot.endsAt}
          </span>,
          slot.room ?? "",
        ])}
      />

      {canManage && !archived ? (
        <div className="max-w-2xl">
          <BatchForm
            action={updateBatchAction}
            batchId={batch.id}
            current={{
              name: batch.name,
              capacity: batch.capacity,
              slots: formatSlotLines(batch.slots),
            }}
          />
        </div>
      ) : null}

      {canManage ? (
        <section
          aria-labelledby="status"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="status" className="text-lg font-semibold">
            {a.status}
          </h2>
          {archived ? null : (
            <p className="text-sm text-slate-700">{a.archiveNote}</p>
          )}
          <ArchiveForm
            archived={archived}
            archiveAction={archiveBatchAction}
            restoreAction={restoreBatchAction}
            idName="batchId"
            id={batch.id}
          />
        </section>
      ) : null}
    </div>
  );
}
