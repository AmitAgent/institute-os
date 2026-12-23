import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { INTERVENTION_ACTIONS } from "@/lib/db/schema/interventions";
import { messages } from "@/lib/messages";
import { interventionFormChoices } from "@/modules/education/interventions";
import { asInterventionNotice } from "@/modules/education/interventions-notices";
import { requirePermission } from "@/modules/identity-access/context";
import { institutionToday } from "@/modules/staff";
import { createAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.interventions;
const field = "min-h-11 rounded-md border border-slate-500 px-2";

/** Plan an intervention for one concept in one class or batch (Phase 64). */
export default async function NewInterventionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requirePermission("interventions.manage");
  const query = await searchParams;
  const groupKey = query.group ?? "";
  const conceptId = query.concept ?? "";
  const [choices, today] = await Promise.all([
    interventionFormChoices(getDb(), access, groupKey, conceptId),
    institutionToday(getDb(), access.tenantId),
  ]);
  if (!choices) notFound();
  const notice = asInterventionNotice(query.notice);
  const back = `/admin/interventions/new?group=${encodeURIComponent(choices.scope.groupKey)}&concept=${choices.scope.concept.id}`;
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <Link
        href={`/admin/insights/${choices.scope.concept.id}?group=${encodeURIComponent(choices.scope.groupKey)}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.backToConcept}
      </Link>
      <h1 className="text-wrap-name text-2xl font-semibold">
        {m.newTitle
          .replace("{concept}", choices.scope.concept.title)
          .replace("{group}", choices.scope.groupLabel)}
      </h1>
      {notice ? <Alert variant="warning">{m.notices[notice]}</Alert> : null}
      <form action={createAction} className="flex flex-col gap-4">
        <input type="hidden" name="back" value={back} />
        <input type="hidden" name="group" value={choices.scope.groupKey} />
        <input
          type="hidden"
          name="conceptId"
          value={choices.scope.concept.id}
        />
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.action}</span>
          <select name="action" className={field} defaultValue="reteach">
            {INTERVENTION_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {m.actions[a]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.plan}</span>
          <textarea
            name="plan"
            required
            maxLength={500}
            rows={3}
            className="rounded-md border border-slate-500 p-2"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.plannedOn}</span>
          <input
            type="date"
            name="plannedOn"
            defaultValue={today}
            required
            className={field}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.followUpOn}</span>
          <input type="date" name="followUpOn" className={field} />
        </label>
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-medium">{m.children}</legend>
          {choices.children.map((c) => (
            <label
              key={c.enrollmentId}
              className="flex min-h-11 items-center gap-2"
            >
              <input
                type="checkbox"
                name="enrollmentId"
                value={c.enrollmentId}
                defaultChecked={query.child === c.enrollmentId}
                className="h-5 w-5"
              />
              {c.fullName}
            </label>
          ))}
        </fieldset>
        {choices.steps.length ? (
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">{m.step}</span>
            <select
              name="recommendationId"
              className={field}
              defaultValue={query.step ?? ""}
            >
              <option value="">{m.noStep}</option>
              {choices.steps.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.childName ? `${s.childName}: ` : ""}
                  {s.text}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <Button type="submit" className="self-start">
          {m.create}
        </Button>
      </form>
    </div>
  );
}
