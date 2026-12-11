import Link from "next/link";
import { notFound } from "next/navigation";
import { MarkingForm } from "@/components/attendance/attendance-forms";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  formatAttendanceDate,
  formatCounts,
  getAttendanceSheet,
} from "@/modules/attendance";
import { requirePermission } from "@/modules/identity-access/context";
import { saveMarksAction } from "../../actions";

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
            sheet.submittedAt
              ? new Intl.DateTimeFormat("en-IN", {
                  dateStyle: "medium",
                  timeStyle: "short",
                  timeZone: "Asia/Kolkata",
                }).format(sheet.submittedAt)
              : "",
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
    </div>
  );
}
