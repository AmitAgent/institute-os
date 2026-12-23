import Link from "next/link";
import { notFound } from "next/navigation";
import {
  PracticeNotice,
  PracticeRunner,
  PracticeSummary,
} from "@/components/education/practice-view";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { asNotice } from "@/modules/education/practice-notices";
import { requirePermission } from "@/modules/identity-access/context";
import { myAttempt, myAttemptReflection } from "@/modules/student-portal";
import { ReflectionPanel } from "@/components/education/experience-parts";
import {
  deleteReflectionAction,
  finishAction,
  hintAction,
  moveAction,
  reflectAction,
  saveAnswerAction,
  startPracticeAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.practice;

/** One practice attempt: a question at a time, or the summary once handed in (Phase 62). */
export default async function StudentAttemptPage({
  params,
  searchParams,
}: {
  params: Promise<{ attemptId: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const access = await requirePermission("portal.student.access");
  const { attemptId } = await params;
  const [attempt, query, reflection] = await Promise.all([
    myAttempt(getDb(), access, attemptId),
    searchParams,
    myAttemptReflection(getDb(), access, attemptId),
  ]);
  if (!attempt) notFound();
  const lang = attempt.language === "hi" ? "hi" : "en";
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/student/practice"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.backToList}
      </Link>
      <h1 className="text-wrap-name text-2xl font-semibold">
        {attempt.status === "submitted" ? m.summaryTitle : attempt.title}
      </h1>
      <PracticeNotice code={asNotice(query.notice)} />
      {attempt.status === "submitted" ? (
        <>
          <PracticeSummary attempt={attempt} lang={lang} />
          {reflection ? (
            <ReflectionPanel
              attemptId={attemptId}
              prompts={reflection.prompts}
              answers={reflection.answers}
              save={reflectAction}
              remove={deleteReflectionAction}
            />
          ) : null}
        </>
      ) : (
        <PracticeRunner
          attempt={attempt}
          lang={lang}
          actions={{
            start: startPracticeAction,
            save: saveAnswerAction,
            hint: hintAction,
            move: moveAction,
            finish: finishAction,
          }}
        />
      )}
    </div>
  );
}
