import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import {
  DemoBadge,
  ResultList,
  SheetStatusBadge,
} from "@/components/exams/exam-parts";
import { ButtonForm } from "@/components/exams/exam-forms";
import {
  MarkCorrectionForm,
  MarksEntryForm,
} from "@/components/exams/marks-forms";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  getMarkSheet,
  listSheetCorrections,
  plainNumber,
  publishEffect,
  sheetShareView,
  touchedSheet,
} from "@/modules/examinations";
import { attendanceTimeZone } from "@/modules/attendance";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  approveSheetAction,
  correctMarkAction,
  publishSheetAction,
  saveMarksAction,
} from "../../actions";
import { SharePanel } from "./share-panel";

export const dynamic = "force-dynamic";

const m = messages.exams;

/**
 * One mark sheet (Phase 22A.2, 22B.2). The subject teacher enters and submits marks on a draft; overseers in the
 * branch read it, approve it, publish it and correct marks, never on a sheet they worked on. Anyone else, and any
 * foreign or malformed id, gets 404. The services check every rule again.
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
  const own = await touchedSheet(db, access, {
    id: view.id,
    submittedByUserId: view.submittedByUserId,
  });
  const canApprove =
    view.oversees &&
    view.status === "submitted" &&
    can(access, "exams.approve");
  const canPublish =
    view.oversees &&
    view.status === "in_review" &&
    can(access, "exams.publish");
  const effect = canPublish
    ? await publishEffect(getDb(), access, view.id)
    : null;
  const canCorrect =
    view.oversees &&
    view.status !== "draft" &&
    can(
      access,
      view.status === "published" ? "exams.publish" : "exams.approve",
    );
  const corrections =
    view.status === "draft"
      ? []
      : ((await listSheetCorrections(db, access, view.id)) ?? []);
  const share = await sheetShareView(db, access, view.id);
  const timeZone = await attendanceTimeZone(db, access.tenantId);
  const when = (value: Date) =>
    new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(value);
  const value = (absent: boolean, marks: string | null) =>
    absent ? m.absent : plainNumber(marks);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{
          href: view.oversees
            ? `/admin/exams/${view.examinationId}`
            : "/admin/exams",
          label: view.examName,
        }}
        title={
          <>
            {view.subjectName} · {view.groupLabel}
          </>
        }
        description={
          <div className="flex flex-col gap-1">
            <p className="flex flex-wrap items-center gap-2 text-ink-muted">
              <SheetStatusBadge status={view.status} />
              <span>
                {m.outOf.replace("{max}", plainNumber(view.maxMarks))}
              </span>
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
        }
      />
      {view.lines.length === 0 ? (
        <EmptyState title={m.emptyRoster} body="" />
      ) : view.canEnter ? (
        <MarksEntryForm
          action={saveMarksAction}
          sheetId={view.id}
          maxMarks={view.maxMarks}
          allowSubmit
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
      {(canApprove || canPublish) && own ? (
        <Alert variant="info">{m.selfReview}</Alert>
      ) : null}
      {canApprove && !own ? (
        <ButtonForm
          action={approveSheetAction}
          hidden={{ sheetId: view.id }}
          label={m.approve}
          pendingLabel={m.approving}
          variant="primary"
        />
      ) : null}
      {canPublish && !own && effect?.releases ? (
        <Alert variant="info">
          {m.publishReleases}{" "}
          {effect.autoNotify ? m.publishNotifies : m.publishNoNotify}
        </Alert>
      ) : null}
      {canPublish && !own ? (
        <ButtonForm
          action={publishSheetAction}
          hidden={{ sheetId: view.id }}
          label={m.publish}
          pendingLabel={m.publishing}
          variant="primary"
        />
      ) : null}
      {canCorrect ? (
        <section aria-labelledby="correct" className="flex flex-col gap-3">
          <h2 id="correct" className="text-lg font-semibold">
            {m.correctionHeading}
          </h2>
          <p className="text-ink-muted">{m.correctionIntro}</p>
          <MarkCorrectionForm
            action={correctMarkAction}
            students={view.lines
              .filter((l) => l.markId)
              .map((l) => ({
                value: l.markId!,
                label: `${l.fullName} (${value(l.absent, l.marks)})`,
              }))}
          />
        </section>
      ) : null}
      {share ? (
        <SharePanel view={view} share={share} when={when} markLabel={value} />
      ) : null}
      {view.status !== "draft" ? (
        <section aria-labelledby="history" className="flex flex-col gap-3">
          <h2 id="history" className="text-lg font-semibold">
            {m.historyHeading}
          </h2>
          {corrections.length === 0 ? (
            <p className="text-ink-muted">{m.noHistory}</p>
          ) : (
            <ol className="flex flex-col gap-2">
              {corrections.map((c) => (
                <li
                  key={c.id}
                  className="text-wrap-name rounded-control border border-line p-3 bg-surface"
                >
                  {m.historyEntry
                    .replace("{student}", c.studentName)
                    .replace("{from}", value(c.previousAbsent, c.previousMarks))
                    .replace("{to}", value(c.newAbsent, c.newMarks))
                    .replace("{by}", c.correctedBy)
                    .replace("{date}", when(c.correctedAt))
                    .replace("{reason}", c.reason)}
                </li>
              ))}
            </ol>
          )}
        </section>
      ) : null}
    </div>
  );
}
