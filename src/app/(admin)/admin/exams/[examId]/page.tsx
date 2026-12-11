import Link from "next/link";
import { notFound } from "next/navigation";
import { ButtonForm, ExamForm, PaperForm } from "@/components/exams/exam-forms";
import { Badge, DemoBadge } from "@/components/exams/exam-parts";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  ExaminationNotFoundError,
  examCategoryChoices,
  getExamination,
  listGradeScales,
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
  const [scales, subjects] = manage
    ? await Promise.all([
        listGradeScales(db, access),
        listPaperSubjectOptions(db, access, exam),
      ])
    : [[], []];
  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <Link
        href="/admin/exams"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.title}
      </Link>
      <div className="flex flex-col gap-2">
        <h1 className="text-wrap-name text-2xl font-semibold">{exam.name}</h1>
        <p className="flex flex-wrap items-center gap-2 text-slate-700">
          <Badge>{m.kinds[exam.kind]}</Badge>
          <Badge>{m.categories[exam.category]}</Badge>
          {exam.archived ? <Badge>{m.archived}</Badge> : null}
          <span>
            {exam.groupLabel} · {exam.branchName}
          </span>
        </p>
        <p className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
          {m.scale}: {exam.gradeScaleName}
          {exam.gradeScaleIsDemo ? <DemoBadge /> : null}
        </p>
        {exam.gradeScaleIsDemo ? (
          <Alert variant="warning">{m.demoHint}</Alert>
        ) : null}
        {exam.archived ? <Alert variant="info">{m.archivedNote}</Alert> : null}
      </div>

      <section aria-labelledby="papers-heading" className="flex flex-col gap-3">
        <h2 id="papers-heading" className="text-xl font-semibold">
          {m.papersHeading}
        </h2>
        {exam.papers.length === 0 ? <p>{m.noPapers}</p> : null}
        <ul className="flex flex-col gap-3">
          {exam.papers.map((paper) => (
            <li
              key={paper.id}
              className="flex flex-col gap-3 rounded-md border border-slate-300 p-3"
            >
              <p className="font-medium">
                {paper.subjectName}{" "}
                <span className="font-normal text-slate-700">
                  {m.outOf.replace("{max}", plainNumber(paper.maxMarks))}
                </span>
              </p>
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
          <div className="rounded-md border border-dashed border-slate-400 p-3">
            <PaperForm
              action={addPaperAction}
              examId={exam.id}
              subjects={subjects}
            />
          </div>
        ) : null}
      </section>

      {manage ? (
        <section aria-labelledby="edit-heading" className="flex flex-col gap-3">
          <h2 id="edit-heading" className="text-xl font-semibold">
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
