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
import { getMyChildAttempt } from "@/modules/parent-portal";
import {
  finishAction,
  hintAction,
  moveAction,
  saveAnswerAction,
  startPracticeAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.practice;

/** One attempt of a child, with a parent helping (Phase 62). Only a child this parent may see. */
export default async function ChildAttemptPage({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string; attemptId: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { studentId, attemptId } = await params;
  const [attempt, query] = await Promise.all([
    getMyChildAttempt(getDb(), access, studentId, attemptId),
    searchParams,
  ]);
  if (!attempt) notFound();
  const lang = attempt.language === "hi" ? "hi" : "en";
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={`/parent/children/${studentId}/practice`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.backToList}
      </Link>
      <h1 className="text-wrap-name text-2xl font-semibold">
        {attempt.status === "submitted" ? m.summaryTitle : attempt.title}
      </h1>
      <PracticeNotice code={asNotice(query.notice)} />
      {attempt.status === "submitted" ? (
        <PracticeSummary attempt={attempt} lang={lang} />
      ) : (
        <PracticeRunner
          attempt={attempt}
          lang={lang}
          extra={{ studentId }}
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
