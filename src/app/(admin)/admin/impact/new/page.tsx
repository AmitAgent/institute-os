import Link from "next/link";
import { EvaluationFields } from "@/components/education/evaluation-fields";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { cohortChoices } from "@/modules/education/impact";
import { asImpactNotice } from "@/modules/education/impact-notices";
import { requirePermission } from "@/modules/identity-access/context";
import { createEvaluationAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.impact;

/** Set up an evaluation (Phase 65): question, design, classes, measures and windows. Owner only. */
export default async function NewEvaluationPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const access = await requirePermission("impact.manage");
  const [choices, query] = await Promise.all([
    cohortChoices(getDb(), access),
    searchParams,
  ]);
  const notice = asImpactNotice(query.notice);
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <Link
        href="/admin/impact"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <h1 className="text-2xl font-semibold">{m.newTitle}</h1>
      {notice ? <Alert variant="warning">{m.notices[notice]}</Alert> : null}
      <form action={createEvaluationAction} className="flex flex-col gap-4">
        <EvaluationFields choices={choices} started={false} />
        <Button type="submit" className="self-start">
          {m.save}
        </Button>
      </form>
    </div>
  );
}
