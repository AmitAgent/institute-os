import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ButtonForm, ExamForm, PaperForm } from "@/components/exams/exam-forms";
import {
  Badge,
  DemoBadge,
  SheetStatusBadge,
} from "@/components/exams/exam-parts";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  ExaminationNotFoundError,
  examCategoryChoices,
  getExamination,
  listGradeScales,
  listPaperSheets,
  listPaperSubjectOptions,
  plainNumber,
} from "@/modules/examinations";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  addPaperAction,
  archiveExamAction,
  removePaperAction,
  updateExamAction,
  updatePaperAction,
} from "../actions";
import { ResultsPanel } from "./results-panel";

export const dynamic = "force-dynamic";

const m = messages.exams;

/** One examination: its papers and setup (22A.1). */
export default async function ExamPage({
  params,
}: {
  params: Promise<{ examId: string }>;
}) {
  const access = await requirePermission("exams.read");
  const { examId } = await params;
  const db = getDb();
  let exam;
  try {
    exam = await getExamination(db, access, examId);
  } catch (error) {
    if (error instanceof ExaminationNotFoundError) notFound();
    throw error;
  }
  const manage = can(access, "exams.manage") && !exam.archived;
  const sheets = await listPaperSheets(
    db,
    access,
    exam.papers.map((p) => p.id),
  );
  const [scales, subjects] = manage
    ? await Promise.all([
        listGradeScales(db, access),
        listPaperSubjectOptions(db, access, exam),
      ])
    : [[], []];
  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <PageHeader
        back={{ href: "/admin/exams", label: m.title }}
        title={exam.name}
        description={
          <div className="flex flex-col gap-1">
            <p className="flex flex-wrap items-center gap-2 text-ink-muted">
              <Badge>{m.kinds[exam.kind]}</Badge>
              <Badge>{m.categories[exam.category]}</Badge>
              {exam.archived ? <Badge>{m.archived}</Badge> : null}
              <span>
                {exam.groupLabel} · {exam.branchName}
              </span>
            </p>
            <p className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
              {m.scale}: {exam.gradeScaleName}
              {exam.gradeScaleIsDemo ? <DemoBadge /> : null}
            </p>
            {exam.gradeScaleIsDemo ? (
              <Alert variant="warning">{m.demoHint}</Alert>
            ) : null}
            {exam.archived ? (
              <Alert variant="info">{m.archivedNote}</Alert>
            ) : null}
          </div>
        }
      />

      {exam.hasMarks ? (
        <Link
          href={`/admin/exams/${exam.id}/results`}
          className={buttonClass("secondary", "self-start")}
        >
          {m.viewResults}
        </Link>
      ) : null}

      <section aria-labelledby="papers-heading" className="flex flex-col gap-3">
        <h2 id="papers-heading" className="text-lg font-semibold">
          {m.papersHeading}
        </h2>
        {exam.papers.length === 0 ? <p>{m.noPapers}</p> : null}
        <ul className="flex flex-col gap-3">
          {exam.papers.map((paper) => (
            <li
              key={paper.id}
              className="flex flex-col gap-3 rounded-control border border-line p-3 bg-surface"
            >
              <p className="font-medium">
                {paper.subjectName}{" "}
                <span className="font-normal text-ink-muted">
                  {m.outOf.replace("{max}", plainNumber(paper.maxMarks))}
                </span>
              </p>
              {(sheets.get(paper.id) ?? []).length === 0 ? (
                <p className="text-sm text-ink-muted">{m.noSheets}</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {(sheets.get(paper.id) ?? []).map((s) => (
                    <li key={s.id}>
                      <Link
                        href={`/admin/exams/sheets/${s.id}`}
                        className="flex min-h-11 flex-wrap items-center gap-2 font-medium text-brand underline underline-offset-4"
                      >
                        <span>{s.groupLabel}</span>
                        <SheetStatusBadge status={s.status} />
                        <span className="text-sm text-ink-muted no-underline">
                          {m.sheetEntered.replace(
                            "{entered}",
                            String(s.entered),
                          )}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {manage ? (
                <>
                  <PaperForm
                    action={updatePaperAction}
                    examId={exam.id}
                    locked={paper.hasMarks}
                    paper={{
                      id: paper.id,
                      maxMarks: plainNumber(paper.maxMarks),
                      passMarks: plainNumber(paper.passMarks),
                      heldOn: paper.heldOn ?? "",
                    }}
                  />
                  {paper.hasMarks ? null : (
                    <ButtonForm
                      action={removePaperAction}
                      hidden={{ paperId: paper.id }}
                      label={m.removePaper}
                      pendingLabel={m.removingPaper}
                      variant="danger"
                    />
                  )}
                </>
              ) : null}
            </li>
          ))}
        </ul>
        {manage && subjects.length > 0 ? (
          <div className="rounded-control border border-dashed border-line p-3 bg-surface">
            <PaperForm
              action={addPaperAction}
              examId={exam.id}
              subjects={subjects}
            />
          </div>
        ) : null}
      </section>

      <ResultsPanel access={access} examId={exam.id} />

      {manage ? (
        <section aria-labelledby="edit-heading" className="flex flex-col gap-3">
          <h2 id="edit-heading" className="text-lg font-semibold">
            {m.editExam}
          </h2>
          <ExamForm
            action={updateExamAction}
            categories={examCategoryChoices(m.categories, m.kinds)}
            scales={scales.map((s) => ({
              value: s.id,
              label: s.isDemo ? `${s.name} (${m.demo})` : s.name,
            }))}
            initial={{
              examId: exam.id,
              category: exam.category,
              name: exam.name,
              gradeScaleId: exam.gradeScaleId,
              startsOn: exam.startsOn ?? "",
              endsOn: exam.endsOn ?? "",
            }}
          />
          <ButtonForm
            action={archiveExamAction}
            hidden={{ examId: exam.id }}
            label={m.archive}
            pendingLabel={m.archiving}
            variant="danger"
          />
        </section>
      ) : null}
    </div>
  );
}
