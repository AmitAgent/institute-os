import { DataTable } from "@/components/ui/table";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ButtonForm } from "@/components/exams/exam-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  getDistributionPreview,
  getDistributionReport,
} from "@/modules/examinations";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  cancelDistributionAction,
  resendResultAction,
  retryFailedAction,
  sendDistributionAction,
} from "../../../result-actions";

export const dynamic = "force-dynamic";

const m = messages.results;
const channels = messages.messageCentre.channels;
const when = (d: Date) =>
  new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(d);

/**
 * One distribution of results to parents (Phase 40): the preview to confirm before anything is queued, then the
 * delivery report with per-parent resend, retry of failed messages, and stop or resume of unsent ones.
 */
export default async function DistributionPage({
  params,
}: {
  params: Promise<{ examId: string; batchId: string }>;
}) {
  const access = await requirePermission("exams.read");
  const { examId, batchId } = await params;
  const db = getDb();
  const report = await getDistributionReport(db, access, batchId);
  if (!report || report.batch.examinationId !== examId) notFound();
  const b = report.batch;
  const preview =
    b.status === "preview_ready"
      ? await getDistributionPreview(db, access, batchId)
      : null;
  const back = (
    <Link
      href={`/admin/exams/${examId}`}
      className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
    >
      {b.examName}
    </Link>
  );
  if (preview) {
    const p = preview.preview;
    return (
      <div className="flex max-w-4xl flex-col gap-6">
        {back}
        <PageHeader
          title={m.previewTitle.replace("{exam}", p.examName)}
          description={m.previewIntro}
        />
        {p.channels.length === 0 ? (
          <Alert variant="warning">{m.noChannel}</Alert>
        ) : null}
        <p className="font-medium">
          {m.previewCounts
            .replace("{students}", String(p.counts.eligibleStudents))
            .replace("{guardians}", String(p.counts.eligibleGuardians))
            .replace("{skipped}", String(p.counts.skippedGuardians))
            .replace("{excluded}", String(p.counts.excludedStudents))}
        </p>
        <div className="rounded-control border border-line bg-sunken p-3">
          <p className="text-sm font-medium">{m.sample}</p>
          <p lang="hi">{p.sample}</p>
        </div>
        {p.unpublishedGroups.length > 0 ? (
          <section className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold">{m.unpublishedHeading}</h2>
            <ul className="list-disc pl-5">
              {p.unpublishedGroups.map((g) => (
                <li key={g.groupKey}>{g.label}</li>
              ))}
            </ul>
          </section>
        ) : null}
        {p.excluded.length > 0 ? (
          <section className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold">{m.excludedHeading}</h2>
            <ul className="list-disc pl-5">
              {p.excluded.map((x, i) => (
                <li key={i}>
                  {x.fullName} ({x.groupLabel}):{" "}
                  {m.reasons[x.reason] ?? x.reason}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{m.guardiansHeading}</h2>
          <DataTable
            caption={m.guardiansHeading}
            headers={[m.colStudent, m.colParent, m.colChannel, m.colState]}
            rows={p.guardians.map((g) => [
              g.studentName,
              g.guardianName,
              channels[g.channel],
              g.decision === "send" || g.decision === "later"
                ? m.decisions[g.decision]
                : (m.reasons[g.decision] ?? g.decision),
            ])}
          />
        </section>
        {can(access, "exams.distribute") ? (
          <div className="flex flex-wrap gap-3">
            <ButtonForm
              action={sendDistributionAction}
              hidden={{ batchId: b.id }}
              label={m.send}
              pendingLabel={m.sending}
              variant="primary"
            />
            <ButtonForm
              action={cancelDistributionAction}
              hidden={{ batchId: b.id }}
              label={m.stop}
              pendingLabel={m.stopping}
            />
          </div>
        ) : null}
      </div>
    );
  }
  const failed = report.lines.some((l) => l.state === "failed");
  const unsent = report.lines.some((l) => l.state === "queued");
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      {back}
      <PageHeader
        title={m.reportTitle.replace("{exam}", b.examName)}
        description={m.reportBy
          .replace("{by}", b.initiatedBy)
          .replace("{mode}", m.modes[b.mode])
          .replace("{date}", when(b.createdAt))
          .replace("{status}", m.batchStatuses[b.status])}
      />
      <div className="flex flex-wrap gap-3">
        {can(access, "exams.resend") && failed ? (
          <ButtonForm
            action={retryFailedAction}
            hidden={{ batchId: b.id }}
            label={m.retryFailed}
            pendingLabel={m.retrying}
          />
        ) : null}
        {can(access, "exams.distribute") && unsent ? (
          <ButtonForm
            action={cancelDistributionAction}
            hidden={{ batchId: b.id }}
            label={m.stop}
            pendingLabel={m.stopping}
          />
        ) : null}
        {can(access, "exams.distribute") && b.status === "cancelled" ? (
          <ButtonForm
            action={sendDistributionAction}
            hidden={{ batchId: b.id }}
            label={m.resume}
            pendingLabel={m.sending}
          />
        ) : null}
      </div>
      {report.lines.length === 0 ? <p>{m.noLines}</p> : null}
      {report.lines.length > 0 ? (
        <DataTable
          caption={m.guardiansHeading}
          headers={[
            m.colStudent,
            m.colParent,
            m.colChannel,
            m.colTo,
            m.colState,
            m.resend,
          ]}
          rows={report.lines.map((l) => [
            l.studentName,
            l.guardianName,
            channels[l.channel as keyof typeof channels],
            l.maskedDestination ?? "—",
            <span key="c">
              {m.counts[l.state]}
              {l.error ? ` (${m.reasons[l.error] ?? l.error})` : ""}
            </span>,
            can(access, "exams.resend") &&
            l.status !== "skipped" &&
            l.state !== "queued" &&
            l.state !== "processing" ? (
              <ButtonForm
                action={resendResultAction}
                hidden={{ notificationId: l.id }}
                label={m.resend}
                pendingLabel={m.resending}
              />
            ) : null,
          ])}
        />
      ) : null}
    </div>
  );
}
