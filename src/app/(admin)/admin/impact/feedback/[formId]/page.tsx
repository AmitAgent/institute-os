import { notFound } from "next/navigation";
import { FeedbackForm } from "@/components/education/feedback-form";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { feedbackFormFor } from "@/modules/education/impact";
import { asImpactNotice } from "@/modules/education/impact-notices";
import { requirePermission } from "@/modules/identity-access/context";
import { teacherFeedbackAction } from "../../actions";

export const dynamic = "force-dynamic";

const m = messages.impact;

/** The anonymous teacher form of an impact pilot (Phase 65), for teachers of a class in it. */
export default async function TeacherFeedbackPage({
  params,
  searchParams,
}: {
  params: Promise<{ formId: string }>;
  searchParams: Promise<{ saved?: string; notice?: string }>;
}) {
  const access = await requirePermission("impact.respond");
  const { formId } = await params;
  const [form, query] = await Promise.all([
    feedbackFormFor(getDb(), access, formId, "teacher"),
    searchParams,
  ]);
  if (!form) notFound();
  const notice = asImpactNotice(query.notice);
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <h1 className="text-wrap-name text-2xl font-semibold">
        {m.feedbackTitle.replace("{title}", form.evaluationTitle)}
      </h1>
      <p className="text-slate-700">{m.feedbackIntro}</p>
      {notice ? <Alert variant="warning">{m.notices[notice]}</Alert> : null}
      {query.saved ? (
        <Alert variant="success">{m.feedbackDone}</Alert>
      ) : form.answered ? (
        <Alert variant="info">{m.feedbackAnswered}</Alert>
      ) : (
        <FeedbackForm
          action={teacherFeedbackAction}
          formId={form.id}
          questions={form.questions}
          comment
        />
      )}
    </div>
  );
}
