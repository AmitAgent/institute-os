import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AbsenceAlertForm,
  CorrectionForm,
  MarkingForm,
} from "@/components/attendance/attendance-forms";
import { ReadOnlyRegister } from "@/components/attendance/student-card";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  attendanceStatusOptions,
  attendanceTimeZone,
  formatAttendanceDate,
  formatCounts,
  cardMode,
  getAbsencePanel,
  getAttendanceSheet,
  listSessionCorrections,
} from "@/modules/attendance";
import { requirePermission } from "@/modules/identity-access/context";
import {
  correctMarkAction,
  saveMarksAction,
  sendAbsenceAlertsAction,
} from "../../actions";

const m = messages.attendance;

/**
 * One register (Phase 20A.2). A teacher of the group marks a draft here; everyone else allowed to read it (a reviewer
 * in its branch) sees it read-only. Anyone else, and any foreign or malformed id, gets 404.
 */
export default async function AttendanceSessionPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const access = await requirePermission("attendance.read");
  const { sessionId } = await params;
  const db = getDb();
  const sheet = await getAttendanceSheet(db, access, sessionId);
  if (!sheet) notFound();
  const corrections =
    sheet.status === "submitted"
      ? ((await listSessionCorrections(db, access, sheet.id)) ?? [])
      : [];
  const timeZone = await attendanceTimeZone(db, access.tenantId);
  const panel = await getAbsencePanel(db, access, sheet.id);
  // Phase 68: only whether the card is on; its data loads in the browser after the register is shown.
  const cardsUrl = (await cardMode(db, access.tenantId))
    ? `/admin/attendance/sessions/${sheet.id}/cards`
    : undefined;
  const when = (value: Date) =>
    new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(value);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/attendance"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.back}
      </Link>
      <div>
        <h1 className="text-wrap-name text-2xl font-semibold">
          {sheet.groupLabel}
        </h1>
        <p className="mt-1 text-slate-700">
          {m.sheetMeta
            .replace("{date}", formatAttendanceDate(sheet.sessionDate))
            .replace("{session}", sheet.sessionLabel)}
        </p>
        <p className="mt-1 text-sm text-slate-700">
          {formatCounts(sheet.counts)}
        </p>
      </div>
      {sheet.status === "submitted" ? (
        <Alert variant="info">
          {m.submittedOn.replace(
            "{date}",
            sheet.submittedAt ? when(sheet.submittedAt) : "",
          )}
        </Alert>
      ) : (
        <Alert variant="info">{m.draftNote}</Alert>
      )}
      {sheet.rows.length === 0 ? (
        <EmptyState title={m.noStudents} body="" />
      ) : sheet.canMark ? (
        <MarkingForm
          action={saveMarksAction}
          sessionId={sheet.id}
          cardsUrl={cardsUrl}
          rows={sheet.rows.map((r) => ({
            enrollmentId: r.enrollmentId,
            fullName: r.fullName,
            admissionNumber: r.admissionNumber,
            status: r.status,
          }))}
        />
      ) : (
        <ReadOnlyRegister
          rows={sheet.rows.map((r) => ({
            enrollmentId: r.enrollmentId,
            fullName: r.fullName,
            status: r.status,
          }))}
          cardsUrl={cardsUrl}
          statusText={{ ...m.statuses, "": m.unmarked }}
        />
      )}
      {panel && sheet.status === "submitted" ? (
        <section aria-labelledby="alerts" className="flex flex-col gap-3">
          <h2 id="alerts" className="text-lg font-semibold">
            {m.alertsHeading}
          </h2>
          {panel.mode === "off" ? (
            <p className="text-slate-700">{m.alertsOff}</p>
          ) : panel.channels.length === 0 ? (
            <p className="text-slate-700">{m.alertsNoChannel}</p>
          ) : panel.absent.length === 0 ? (
            <p className="text-slate-700">{m.alertsNone}</p>
          ) : (
            <>
              {panel.mode === "auto" ? (
                <p className="text-slate-700">{m.alertsAuto}</p>
              ) : null}
              {panel.sentAt ? (
                <p className="text-sm text-slate-700">
                  {m.alertsSentBy
                    .replace("{date}", when(panel.sentAt))
                    .replace("{person}", panel.sentBy ?? "")}
                </p>
              ) : null}
              <figure className="rounded-md border border-slate-300 bg-slate-50 p-3">
                <figcaption className="text-sm font-medium text-slate-700">
                  {m.alertsPreview}
                </figcaption>
                <p className="mt-1">{panel.preview}</p>
              </figure>
              {panel.canSend ? (
                <AbsenceAlertForm
                  action={sendAbsenceAlertsAction}
                  sessionId={sheet.id}
                  label={m.alertsSendAll.replace(
                    "{count}",
                    String(panel.absent.length),
                  )}
                  confirm={m.alertsConfirm.replace(
                    "{count}",
                    String(panel.absent.length),
                  )}
                />
              ) : null}
              <ul className="flex flex-col gap-2">
                {panel.absent.map((student) => {
                  const lines = panel.lines[student.enrollmentId] ?? [];
                  return (
                    <li
                      key={student.enrollmentId}
                      className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
                    >
                      <span className="text-wrap-name font-medium">
                        {student.fullName}
                      </span>
                      {lines.length === 0 ? (
                        <span className="text-sm text-slate-700">
                          {m.alertsNoLines}
                        </span>
                      ) : (
                        <ul className="text-sm text-slate-700">
                          {lines.map((line, i) => (
                            <li key={i}>
                              {line.guardianName} ·{" "}
                              {messages.messageCentre.channels[line.channel]}
                              {line.event === "absence_corrected"
                                ? ` (${m.alertCorrection})`
                                : ""}
                              : {m.alertStates[line.state]}
                              {line.reason ? ` (${line.reason})` : ""}
                            </li>
                          ))}
                        </ul>
                      )}
                      {panel.canSend ? (
                        <AbsenceAlertForm
                          action={sendAbsenceAlertsAction}
                          sessionId={sheet.id}
                          enrollmentId={student.enrollmentId}
                          label={m.alertsSendOne}
                          confirm={m.alertsConfirm.replace("{count}", "1")}
                          variant="secondary"
                        />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
      ) : null}
      {sheet.canCorrect ? (
        <section aria-labelledby="correct" className="flex flex-col gap-3">
          <h2 id="correct" className="text-lg font-semibold">
            {m.correctHeading}
          </h2>
          <p className="text-slate-700">{m.correctIntro}</p>
          <CorrectionForm
            action={correctMarkAction}
            students={sheet.rows
              .filter((r) => r.recordId && r.status)
              .map((r) => ({
                value: r.recordId!,
                label: `${r.fullName} (${m.statuses[r.status!]})`,
              }))}
            statuses={attendanceStatusOptions}
          />
        </section>
      ) : null}
      {sheet.status === "submitted" ? (
        <section aria-labelledby="history" className="flex flex-col gap-3">
          <h2 id="history" className="text-lg font-semibold">
            {m.historyHeading}
          </h2>
          {corrections.length === 0 ? (
            <p className="text-slate-700">{m.historyEmpty}</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {corrections.map((c) => (
                <li
                  key={c.id}
                  className="rounded-md border border-slate-300 p-3"
                >
                  <p className="text-wrap-name font-medium">
                    {m.historyLine
                      .replace("{student}", c.studentName)
                      .replace("{from}", m.statuses[c.previousStatus])
                      .replace("{to}", m.statuses[c.newStatus])}
                  </p>
                  <p className="text-sm text-slate-700">
                    {m.historyBy
                      .replace("{date}", when(c.correctedAt))
                      .replace("{person}", c.correctedBy)
                      .replace("{reason}", c.reason)}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </section>
      ) : null}
    </div>
  );
}
