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
      className="inline-flex min-h-11 items-center self-start underline"
    >
      {b.examName}
    </Link>
  );
  if (preview) {
    const p = preview.preview;
    return (
      <div className="flex max-w-4xl flex-col gap-6">
        {back}
        <h1 className="text-2xl font-semibold">
          {m.previewTitle.replace("{exam}", p.examName)}
        </h1>
        <p className="text-slate-700">{m.previewIntro}</p>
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
        <div className="rounded-md border border-slate-300 bg-slate-50 p-3">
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
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-300">
                  <th scope="col" className="py-2 pr-3">
                    {m.colStudent}
                  </th>
                  <th scope="col" className="py-2 pr-3">
                    {m.colParent}
                  </th>
                  <th scope="col" className="py-2 pr-3">
                    {m.colChannel}
                  </th>
                  <th scope="col" className="py-2">
                    {m.colState}
                  </th>
                </tr>
              </thead>
              <tbody>
                {p.guardians.map((g, i) => (
                  <tr key={i} className="border-b border-slate-200">
                    <td className="py-2 pr-3">{g.studentName}</td>
                    <td className="py-2 pr-3">{g.guardianName}</td>
                    <td className="py-2 pr-3">{channels[g.channel]}</td>
                    <td className="py-2">
                      {g.decision === "send" || g.decision === "later"
                        ? m.decisions[g.decision]
                        : (m.reasons[g.decision] ?? g.decision)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
      <h1 className="text-2xl font-semibold">
        {m.reportTitle.replace("{exam}", b.examName)}
      </h1>
      <p>
        {m.reportBy
          .replace("{by}", b.initiatedBy)
          .replace("{mode}", m.modes[b.mode])
          .replace("{date}", when(b.createdAt))
          .replace("{status}", m.batchStatuses[b.status])}
      </p>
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
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-300">
                <th scope="col" className="py-2 pr-3">
                  {m.colStudent}
                </th>
                <th scope="col" className="py-2 pr-3">
                  {m.colParent}
                </th>
                <th scope="col" className="py-2 pr-3">
                  {m.colChannel}
                </th>
                <th scope="col" className="py-2 pr-3">
                  {m.colTo}
                </th>
                <th scope="col" className="py-2 pr-3">
                  {m.colState}
                </th>
                <th scope="col" className="py-2">
                  <span className="sr-only">{m.resend}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {report.lines.map((l) => (
                <tr key={l.id} className="border-b border-slate-200">
                  <td className="py-2 pr-3">{l.studentName}</td>
                  <td className="py-2 pr-3">{l.guardianName}</td>
                  <td className="py-2 pr-3">
                    {channels[l.channel as keyof typeof channels]}
                  </td>
                  <td className="py-2 pr-3">{l.maskedDestination ?? "—"}</td>
                  <td className="py-2 pr-3">
                    {m.counts[l.state]}
                    {l.error ? ` (${m.reasons[l.error] ?? l.error})` : ""}
                  </td>
                  <td className="py-2">
                    {can(access, "exams.resend") &&
                    l.status !== "skipped" &&
                    l.state !== "queued" &&
                    l.state !== "processing" ? (
                      <ButtonForm
                        action={resendResultAction}
                        hidden={{ notificationId: l.id }}
                        label={m.resend}
                        pendingLabel={m.resending}
                      />
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
