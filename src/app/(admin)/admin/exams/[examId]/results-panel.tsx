import Link from "next/link";
import { ButtonForm } from "@/components/exams/exam-forms";
import { GroupPickForm, ReasonForm } from "@/components/exams/result-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  getDistributionPanel,
  getExamHistory,
  getExamPublications,
  type Actor,
} from "@/modules/examinations";
import type { AccessContext } from "@/modules/identity-access/policy";
import {
  previewDistributionAction,
  publishCorrectedAction,
  releaseResultsAction,
  withdrawResultAction,
} from "../result-actions";

const m = messages.results;
const when = (d: Date) =>
  new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(d);

function Actors({ label, actors }: { label: string; actors: Actor[] }) {
  if (actors.length === 0) return null;
  return (
    <li>
      {label.replace(
        /\{names?\}/,
        actors
          .map((a) =>
            a.grantedBy
              ? `${a.name} ${m.historyGrant.replace("{name}", a.grantedBy)}`
              : a.name,
          )
          .join(", "),
      )}
    </li>
  );
}

/** Results for parents on an examination page (Phase 40): release, correct, withdraw, send, delivery, history. */
export async function ResultsPanel({
  access,
  examId,
}: {
  access: AccessContext;
  examId: string;
}) {
  const db = getDb();
  const [publications, panel, history] = await Promise.all([
    getExamPublications(db, access, examId),
    getDistributionPanel(db, access, examId),
    getExamHistory(db, access, examId),
  ]);
  if (!publications) return null;
  const released = publications.groups.filter((g) => g.current);
  return (
    <section aria-labelledby="results-heading" className="flex flex-col gap-4">
      <h2 id="results-heading" className="text-lg font-semibold">
        {m.heading}
      </h2>
      <p className="text-ink-muted">{m.intro}</p>
      <Alert variant="info">
        {publications.autoNotify ? m.autoOn : m.autoOff}
      </Alert>
      {publications.groups.length === 0 ? <p>{m.noGroups}</p> : null}
      <ul className="flex flex-col gap-3">
        {publications.groups.map((g) => (
          <li
            key={g.groupKey}
            className="flex flex-col gap-2 rounded-control border border-line p-3 bg-surface"
          >
            <p className="font-medium">{g.groupLabel}</p>
            <p className="text-sm text-ink-muted">
              {m.sheets
                .replace("{published}", String(g.sheets.published))
                .replace("{total}", String(g.sheets.total))}
            </p>
            {g.current ? (
              <p className="text-sm">
                {m.current
                  .replace("{version}", String(g.current.version))
                  .replace("{status}", m.statuses[g.current.status])
                  .replace("{count}", String(g.current.studentCount))
                  .replace("{by}", g.current.publishedBy)
                  .replace("{date}", when(g.current.publishedAt))}
              </p>
            ) : !g.ready ? (
              <p className="text-sm">{m.notReady}</p>
            ) : null}
            {g.changedSinceCurrent ? (
              <Alert variant="warning">{m.changed}</Alert>
            ) : null}
            {publications.canPublish && g.ready && g.versions.length === 0 ? (
              <ButtonForm
                action={releaseResultsAction}
                hidden={{ examId, groupKey: g.groupKey }}
                label={m.release}
                pendingLabel={m.releasing}
                variant="primary"
              />
            ) : null}
            {publications.canPublish &&
            g.ready &&
            g.versions.length > 0 &&
            (g.changedSinceCurrent || !g.current) ? (
              <ReasonForm
                action={publishCorrectedAction}
                hidden={{ examId, groupKey: g.groupKey }}
                label={g.current ? m.publishCorrected : m.republish}
                pendingLabel={m.publishingCorrected}
              />
            ) : null}
            {publications.canPublish && g.current ? (
              <details>
                <summary className="min-h-11 cursor-pointer py-2">
                  {m.withdraw}
                </summary>
                <ReasonForm
                  action={withdrawResultAction}
                  hidden={{ publicationId: g.current.id }}
                  label={m.withdraw}
                  pendingLabel={m.withdrawing}
                  variant="danger"
                />
              </details>
            ) : null}
            {g.versions.length > 0 ? (
              <details>
                <summary className="min-h-11 cursor-pointer py-2">
                  {m.versionsHeading}
                </summary>
                <ul className="flex flex-col gap-2 text-sm">
                  {g.versions.map((v) => (
                    <li key={v.id}>
                      {m.versionLine
                        .replace("{version}", String(v.version))
                        .replace("{status}", m.statuses[v.status])
                        .replace("{count}", String(v.studentCount))
                        .replace("{by}", v.publishedBy)
                        .replace("{date}", when(v.publishedAt))}
                      {v.reason ? (
                        <>
                          <br />
                          {m.versionReason.replace("{reason}", v.reason)}
                        </>
                      ) : null}
                      {v.withdrawnAt ? (
                        <>
                          <br />
                          {m.withdrawnNote
                            .replace("{by}", v.withdrawnBy ?? "")
                            .replace("{date}", when(v.withdrawnAt))
                            .replace("{reason}", v.withdrawReason ?? "")}
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </li>
        ))}
      </ul>

      {panel ? (
        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <h3 className="text-lg font-semibold">{m.distributionHeading}</h3>
          <p className="text-ink-muted">{m.distributionIntro}</p>
          {panel.channels.length === 0 ? (
            <Alert variant="warning">{m.noChannel}</Alert>
          ) : null}
          <p>
            {m.eligibleGuardians.replace(
              "{count}",
              String(panel.eligibleGuardians),
            )}
          </p>
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
            {(
              [
                "queued",
                "sent_to_provider",
                "delivered",
                "failed",
                "skipped",
              ] as const
            ).map((k) => (
              <div
                key={k}
                className="rounded-control border border-line p-2 bg-surface"
              >
                <dt className="text-ink-muted">{m.counts[k]}</dt>
                <dd className="text-lg font-semibold">
                  {k === "delivered"
                    ? panel.counts.delivered + panel.counts.read
                    : k === "queued"
                      ? panel.counts.queued +
                        panel.counts.processing +
                        panel.counts.retry_scheduled
                      : panel.counts[k]}
                </dd>
              </div>
            ))}
          </dl>
          {Object.keys(panel.skipReasons).length > 0 ? (
            <div>
              <p className="font-medium">{m.skipReasonsHeading}</p>
              <ul className="text-sm">
                {Object.entries(panel.skipReasons).map(([reason, n]) => (
                  <li key={reason}>
                    {m.reasons[reason] ?? reason}: {n}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {panel.canDistribute && released.length > 0 ? (
            <GroupPickForm
              action={previewDistributionAction}
              examId={examId}
              groups={publications.groups.map((g) => ({
                value: g.groupKey,
                label: g.groupLabel,
                disabled: !g.current,
              }))}
            />
          ) : null}
          {panel.batches.length > 0 ? (
            <div className="flex flex-col gap-2">
              <p className="font-medium">{m.batchesHeading}</p>
              <ul className="flex flex-col gap-1 text-sm">
                {panel.batches.map((b) => (
                  <li key={b.id}>
                    <Link
                      href={`/admin/exams/${examId}/distribution/${b.id}`}
                      className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                    >
                      {m.batchLine
                        .replace("{date}", when(b.createdAt))
                        .replace(
                          "{mode}",
                          m.modes[b.mode as keyof typeof m.modes],
                        )
                        .replace("{by}", b.initiatedBy)
                        .replace("{status}", m.batchStatuses[b.status])
                        .replace("{queued}", String(b.queuedCount))
                        .replace("{skipped}", String(b.skippedCount))}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {history && history.length > 0 ? (
        <div className="flex flex-col gap-2 border-t border-line pt-4">
          <h3 className="text-lg font-semibold">{m.historyHeading}</h3>
          {history.map((h) => (
            <div key={h.groupKey} className="text-sm">
              <p className="font-medium">{h.groupLabel}</p>
              <ul className="list-disc pl-5">
                <Actors label={m.historyMarksEntered} actors={h.enteredBy} />
                <Actors label={m.historySubmitted} actors={h.submittedBy} />
                <Actors label={m.historyApproved} actors={h.approvedBy} />
                <Actors label={m.historyPublished} actors={h.publishedBy} />
                <Actors label={m.historyPublished} actors={h.releasedBy} />
                <Actors label={m.historySent} actors={h.sentBy} />
              </ul>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
