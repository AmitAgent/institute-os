import Link from "next/link";
import { notFound } from "next/navigation";
import {
  CorrectionForm,
  MarkingForm,
} from "@/components/attendance/attendance-forms";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  attendanceStatusOptions,
  attendanceTimeZone,
  formatAttendanceDate,
  formatCounts,
  getAttendanceSheet,
  listSessionCorrections,
} from "@/modules/attendance";
import { requirePermission } from "@/modules/identity-access/context";
import { correctMarkAction, saveMarksAction } from "../../actions";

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
          rows={sheet.rows.map((r) => ({
            enrollmentId: r.enrollmentId,
            fullName: r.fullName,
            admissionNumber: r.admissionNumber,
            status: r.status,
          }))}
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {sheet.rows.map((row) => (
            <li
              key={row.enrollmentId}
              className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-md border border-slate-300 p-3"
            >
              <span className="text-wrap-name font-medium">{row.fullName}</span>
              <span>{row.status ? m.statuses[row.status] : m.unmarked}</span>
            </li>
          ))}
        </ul>
      )}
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
