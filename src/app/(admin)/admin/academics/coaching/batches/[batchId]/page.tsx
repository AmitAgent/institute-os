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
  getBatchSeats,
  listBatchRoster,
} from "@/modules/academics-coaching";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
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
  const canSeeStudents = can(access, "students.read");
  const tenant = await requireTenant();
  const seats = await getBatchSeats(getDb(), access, batch.id);
  const roster = canSeeStudents
    ? await listBatchRoster(getDb(), access, batch.id)
    : [];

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

      <section aria-labelledby="seats-heading" className="flex flex-col gap-2">
        <h2 id="seats-heading" className="text-lg font-semibold">
          {m.seats}
        </h2>
        <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[14rem_1fr]">
          <dt className="font-medium">{m.seatsUsed}</dt>
          <dd>
            {seats.used}
            {seats.capacity !== null ? ` / ${seats.capacity}` : ""}
          </dd>
          <dt className="font-medium">{m.seatsFree}</dt>
          <dd>{seats.free ?? m.noLimit}</dd>
        </dl>
        {seats.capacity !== null && seats.used > seats.capacity ? (
          <Alert variant="warning">{m.seatsOverbooked}</Alert>
        ) : null}
      </section>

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

      <section
        aria-labelledby="roster-heading"
        className="flex flex-col gap-3 border-t border-slate-300 pt-4"
      >
        <h2 id="roster-heading" className="text-lg font-semibold">
          {m.rosterHeading}
        </h2>
        {!canSeeStudents ? (
          <Alert variant="info">{m.rosterNeedsStudents}</Alert>
        ) : (
          <Table
            caption={m.rosterHeading}
            headers={[
              m.rosterName,
              m.rosterAdmission,
              m.rosterSince,
              m.rosterStatus,
            ]}
            emptyTitle={m.rosterEmpty}
            rows={roster.map((row) => [
              <Link
                key="n"
                href={`/admin/students/${row.studentId}`}
                className="inline-flex min-h-11 items-center underline"
              >
                {row.studentName}
              </Link>,
              row.admissionNumber ?? "",
              formatDate(row.assignedAt, tenant.settings.timezone),
              row.enrollmentStatus === "active" ? "" : m.rosterNoSeat,
            ])}
          />
        )}
      </section>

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
