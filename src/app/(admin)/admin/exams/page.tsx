import Link from "next/link";
import { ButtonForm, GradeScaleForm } from "@/components/exams/exam-forms";
import {
  Badge,
  DemoBadge,
  GradeScaleCard,
  SheetStatusBadge,
} from "@/components/exams/exam-parts";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  listExaminations,
  listGradeScales,
  listMyPapers,
  listReviewQueue,
  listSharedClassTests,
  plainNumber,
} from "@/modules/examinations";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import {
  addDemoScaleAction,
  createScaleAction,
  openSheetAction,
} from "./actions";

export const dynamic = "force-dynamic";

const m = messages.exams;

/** Exams (Phase 22): papers to mark, examinations in the person's branches, grade scales. */
export default async function ExamsPage() {
  const access = await requirePermission("exams.read");
  const db = getDb();
  const manage = can(access, "exams.manage");
  const [exams, scales, myPapers, queue] = await Promise.all([
    listExaminations(db, access),
    listGradeScales(db, access),
    listMyPapers(db, access),
    listReviewQueue(db, access),
  ]);
  const reviews = can(access, "exams.approve") || can(access, "exams.publish");
  const enters = can(access, "exams.enter");
  // Shown while the switch is on, and afterwards for as long as there is something to see or withdraw.
  const sharedTests =
    can(access, "exams.publish") &&
    ((await isFeatureEnabled(db, access.tenantId, "exams.class_test_share")) ||
      (await listSharedClassTests(db, access)).length > 0);
  const oversees =
    exams.length > 0 ||
    manage ||
    can(access, "exams.approve") ||
    can(access, "exams.publish");
  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{m.title}</h1>
          <p className="mt-1 text-slate-700">{m.intro}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/admin/exams/report-cards"
            className="inline-flex min-h-11 items-center rounded-md border border-slate-400 px-4 font-medium hover:bg-slate-50"
          >
            {messages.reportCards.title}
          </Link>
          <Link
            href="/admin/exams/analysis"
            className="inline-flex min-h-11 items-center rounded-md border border-slate-400 px-4 font-medium hover:bg-slate-50"
          >
            {messages.reportCards.analysis}
          </Link>
          {sharedTests ? (
            <Link
              href="/admin/exams/shared"
              className="inline-flex min-h-11 items-center rounded-md border border-slate-400 px-4 font-medium hover:bg-slate-50"
            >
              {messages.classTestShare.listTitle}
            </Link>
          ) : null}
          {can(access, "exams.distribute") ? (
            <Link
              href="/admin/exams/distribute"
              className="inline-flex min-h-11 items-center rounded-md border border-slate-400 px-4 font-medium hover:bg-slate-50"
            >
              {m.sendResults}
            </Link>
          ) : null}
          {can(access, "exams.configure_notifications") ? (
            <Link
              href="/admin/exams/settings"
              className="inline-flex min-h-11 items-center rounded-md border border-slate-400 px-4 font-medium hover:bg-slate-50"
            >
              {m.resultSettings}
            </Link>
          ) : null}
          {manage && scales.length > 0 ? (
            <Link
              href="/admin/exams/new"
              className="inline-flex min-h-11 items-center rounded-md bg-indigo-700 px-4 font-medium text-white hover:bg-indigo-800"
            >
              {m.newExam}
            </Link>
          ) : null}
        </div>
      </div>

      {reviews ? (
        <section
          aria-labelledby="review-heading"
          className="flex flex-col gap-3"
        >
          <h2 id="review-heading" className="text-xl font-semibold">
            {m.reviewHeading}
          </h2>
          <p className="text-slate-700">{m.reviewIntro}</p>
          {queue.length === 0 ? (
            <EmptyState title={m.noReview} body="" />
          ) : (
            <ul className="flex flex-col gap-2">
              {queue.map((q) => (
                <li key={q.sheetId}>
                  <Link
                    href={`/admin/exams/sheets/${q.sheetId}`}
                    className="flex min-h-11 flex-col gap-1 rounded-md border border-slate-300 p-3 hover:bg-slate-50"
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-wrap-name font-medium">
                        {q.examName} · {q.subjectName}
                      </span>
                      <SheetStatusBadge status={q.status} />
                    </span>
                    <span className="text-sm text-slate-700">
                      {q.groupLabel} · {q.branchName}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {enters ? (
        <section
          aria-labelledby="my-papers-heading"
          className="flex flex-col gap-3"
        >
          <h2 id="my-papers-heading" className="text-xl font-semibold">
            {m.myPapersHeading}
          </h2>
          <p className="text-slate-700">{m.myPapersIntro}</p>
          {myPapers.length === 0 ? (
            <EmptyState title={m.noMyPapers} body="" />
          ) : (
            <ul className="flex flex-col gap-2">
              {myPapers.map((p) => (
                <li
                  key={`${p.paperId}|${p.groupKey}`}
                  className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-wrap-name font-medium">
                      {p.examName} · {p.subjectName}
                    </span>
                    {p.status ? <SheetStatusBadge status={p.status} /> : null}
                  </span>
                  <span className="text-sm text-slate-700">
                    {p.groupLabel} ·{" "}
                    {m.outOf.replace("{max}", plainNumber(p.maxMarks))}
                  </span>
                  {p.sheetId ? (
                    <Link
                      href={`/admin/exams/sheets/${p.sheetId}`}
                      className="inline-flex min-h-11 items-center self-start underline"
                    >
                      {p.status === "draft" ? m.openSheet : m.viewSheet}
                    </Link>
                  ) : (
                    <ButtonForm
                      action={openSheetAction}
                      hidden={{ paperId: p.paperId, group: p.groupKey }}
                      label={m.openSheet}
                      pendingLabel={m.savingMarks}
                      variant="primary"
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {oversees ? (
        <section
          aria-labelledby="exams-heading"
          className="flex flex-col gap-3"
        >
          <h2 id="exams-heading" className="text-xl font-semibold">
            {m.examsHeading}
          </h2>
          {exams.length === 0 ? (
            <EmptyState title={m.noExams} body="" />
          ) : (
            <ul className="flex flex-col gap-2">
              {exams.map((exam) => (
                <li key={exam.id}>
                  <Link
                    href={`/admin/exams/${exam.id}`}
                    className="flex min-h-11 flex-col gap-1 rounded-md border border-slate-300 p-3 hover:bg-slate-50"
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-wrap-name font-medium">
                        {exam.name}
                      </span>
                      <Badge>{m.categories[exam.category]}</Badge>
                      {exam.gradeScaleIsDemo ? <DemoBadge /> : null}
                    </span>
                    <span className="text-sm text-slate-700">
                      {exam.groupLabel} · {exam.branchName} ·{" "}
                      {m.papers.replace("{count}", String(exam.paperCount))}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <section aria-labelledby="scales-heading" className="flex flex-col gap-3">
        <h2 id="scales-heading" className="text-xl font-semibold">
          {m.scalesHeading}
        </h2>
        <p className="text-slate-700">{m.scalesIntro}</p>
        {scales.length === 0 ? (
          <EmptyState title={m.noScales} body="" />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {scales.map((scale) => (
              <GradeScaleCard key={scale.id} scale={scale} />
            ))}
          </div>
        )}
        {manage ? (
          <>
            {scales.some((s) => s.isDemo) ? null : (
              <ButtonForm
                action={addDemoScaleAction}
                hidden={{}}
                label={m.addDemo}
                pendingLabel={m.addingDemo}
              />
            )}
            <details className="rounded-md border border-slate-300 p-3">
              <summary className="min-h-11 cursor-pointer content-center font-medium">
                {m.newScale}
              </summary>
              <div className="mt-3">
                <GradeScaleForm action={createScaleAction} />
              </div>
            </details>
          </>
        ) : null}
      </section>
    </div>
  );
}
