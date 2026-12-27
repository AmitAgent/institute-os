import { Card } from "@/components/ui/card";
import { notFound } from "next/navigation";
import { FeedbackForm } from "@/components/education/feedback-form";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { asImpactNotice } from "@/modules/education/impact-notices";
import { requirePermission } from "@/modules/identity-access/context";
import { myFeedbackForm } from "@/modules/student-portal";
import { studentFeedbackAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.impact;

/** The anonymous student form of an impact pilot (Phase 65), for students in a class it covers. */
export default async function StudentFeedbackPage({
  params,
  searchParams,
}: {
  params: Promise<{ formId: string }>;
  searchParams: Promise<{ saved?: string; notice?: string }>;
}) {
  const access = await requirePermission("portal.student.access");
  const { formId } = await params;
  const [form, query] = await Promise.all([
    myFeedbackForm(getDb(), access, formId),
    searchParams,
  ]);
  if (!form) notFound();
  const notice = asImpactNotice(query.notice);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        title={m.feedbackTitle.replace("{title}", form.evaluationTitle)}
        description={m.feedbackIntro}
      />
      {notice ? <Alert variant="warning">{m.notices[notice]}</Alert> : null}
      {query.saved ? (
        <Alert variant="success">{m.feedbackDone}</Alert>
      ) : form.answered ? (
        <Alert variant="info">{m.feedbackAnswered}</Alert>
      ) : (
        <Card>
          <FeedbackForm
            action={studentFeedbackAction}
            formId={form.id}
            questions={form.questions}
            comment={false}
          />
        </Card>
      )}
    </div>
  );
}
