import Link from "next/link";
import { notFound } from "next/navigation";
import {
  DemoBadge,
  ResultList,
  SheetStatusBadge,
} from "@/components/exams/exam-parts";
import { MarksEntryForm } from "@/components/exams/marks-forms";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getMarkSheet, plainNumber } from "@/modules/examinations";
import { requirePermission } from "@/modules/identity-access/context";
import { saveMarksAction } from "../../actions";

export const dynamic = "force-dynamic";

const m = messages.exams;

/**
 * One mark sheet (Phase 22A.2). The subject teacher enters marks on a draft; overseers in the branch read it. Anyone
 * else, and any foreign or malformed id, gets 404.
 */
export default async function MarkSheetPage({
  params,
}: {
  params: Promise<{ sheetId: string }>;
}) {
  const access = await requirePermission("exams.read");
  const { sheetId } = await params;
  const db = getDb();
  const view = await getMarkSheet(db, access, sheetId);
  if (!view) notFound();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={
          view.oversees ? `/admin/exams/${view.examinationId}` : "/admin/exams"
        }
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {view.examName}
      </Link>
      <div className="flex flex-col gap-2">
        <h1 className="text-wrap-name text-2xl font-semibold">
          {view.subjectName} · {view.groupLabel}
        </h1>
        <p className="flex flex-wrap items-center gap-2 text-slate-700">
          <SheetStatusBadge status={view.status} />
          <span>{m.outOf.replace("{max}", plainNumber(view.maxMarks))}</span>
          <span>
            {m.summary
              .replace("{entered}", String(view.entered))
              .replace("{total}", String(view.lines.length))}
          </span>
          {view.gradeScaleIsDemo ? <DemoBadge /> : null}
        </p>
        {view.gradeScaleIsDemo ? (
          <Alert variant="warning">{m.demoHint}</Alert>
        ) : null}
      </div>
      {view.lines.length === 0 ? (
        <EmptyState title={m.emptyRoster} body="" />
      ) : view.canEnter ? (
        <MarksEntryForm
          action={saveMarksAction}
          sheetId={view.id}
          maxMarks={view.maxMarks}
          allowSubmit={false}
          rows={view.lines.map((l) => ({
            enrollmentId: l.enrollmentId,
            fullName: l.fullName,
            admissionNumber: l.admissionNumber,
            absent: l.absent,
            marks: l.marks === null ? "" : plainNumber(l.marks),
          }))}
        />
      ) : (
        <ResultList lines={view.lines} />
      )}
    </div>
  );
}
