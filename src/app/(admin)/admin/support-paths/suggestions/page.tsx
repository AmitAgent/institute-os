import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { OTHER_EXPLANATIONS } from "@/lib/db/schema/support-paths";
import { messages } from "@/lib/messages";
import { listSuggestions } from "@/modules/education/support";
import { requirePermission } from "@/modules/identity-access/context";
import { decideAction, outcomesAction, proposeAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.supportPaths;
const field = "min-h-11 rounded-md border border-slate-400 px-2";
const button =
  "min-h-11 self-start rounded-md border border-slate-500 px-4 font-medium";

/**
 * Support suggestions for one class and concept (Phase 71): each with its evidence, its reasoning and the other
 * explanations to rule out; the teacher accepts, edits or rejects. Only for the class's teachers and reviewers.
 */
export default async function SuggestionsPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string; concept?: string; outcome?: string }>;
}) {
  const access = await requirePermission("insights.record");
  const { group = "", concept = "", outcome } = await searchParams;
  const found = await listSuggestions(getDb(), access, {
    groupKey: group,
    conceptId: concept,
  });
  if (!found) notFound();
  const hidden = (
    <>
      <input type="hidden" name="groupKey" value={group} />
      <input type="hidden" name="conceptId" value={concept} />
    </>
  );
  const notice = !outcome
    ? null
    : outcome === "saved"
      ? { ok: true, text: m.saved }
      : outcome === "no-path"
        ? { ok: false, text: m.noPath }
        : outcome.startsWith("proposed:")
          ? { ok: true, text: m.proposed.replace("{count}", outcome.slice(9)) }
          : outcome.startsWith("outcomes:")
            ? {
                ok: true,
                text: m.outcomesChecked.replace("{count}", outcome.slice(9)),
              }
            : { ok: false, text: m.failed.replace("{error}", outcome) };
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/support-paths"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">
          {m.suggestionsTitle}: {found.groupLabel} · {found.conceptTitle}
        </h1>
        <p className="text-slate-700">{m.suggestionsIntro}</p>
      </div>
      {notice ? (
        <Alert variant={notice.ok ? "success" : "error"}>{notice.text}</Alert>
      ) : null}
      {found.pathId ? null : <Alert variant="info">{m.noPath}</Alert>}
      <div className="flex flex-wrap gap-3">
        <form action={proposeAction}>
          {hidden}
          <button type="submit" className={button}>
            {m.propose}
          </button>
        </form>
        <form action={outcomesAction}>
          {hidden}
          <button type="submit" className={button}>
            {m.checkOutcomes}
          </button>
        </form>
      </div>
      {found.suggestions.length === 0 ? (
        <p>{m.noSuggestions}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {found.suggestions.map((s) => (
            <li
              key={s.id}
              className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
            >
              <p className="flex flex-wrap items-center gap-2">
                <span className="text-wrap-name font-medium">{s.fullName}</span>
                <span className="rounded border border-slate-400 px-2 py-0.5 text-sm">
                  {m.directions[s.direction]}
                </span>
                <span className="text-sm text-slate-700">
                  {m.decisionStatuses[s.status]}
                </span>
              </p>
              <p>
                {m.kinds[s.step.kind]}: {s.step.activityTitle}
              </p>
              {s.finalStep ? (
                <p className="text-sm">
                  → {m.kinds[s.finalStep.kind]}: {s.finalStep.activityTitle}
                </p>
              ) : null}
              <p className="text-sm">{s.reasoning}</p>
              <p className="text-sm text-slate-700">
                {m.evidence.replace(
                  "{list}",
                  s.evidence
                    .map(
                      (e) =>
                        `${e.result.replace("_", " ")} (${e.type.replace(/_/g, " ")})`,
                    )
                    .join(", "),
                )}
              </p>
              <p className="text-sm text-slate-700">
                {m.alternatives.replace(
                  "{list}",
                  s.alternatives.map((a) => m.others[a]).join(", "),
                )}
              </p>
              {s.otherReason ? (
                <p className="text-sm">
                  {m.otherReason}: {m.others[s.otherReason]}
                </p>
              ) : null}
              {s.teacherNote ? (
                <p className="text-sm">{s.teacherNote}</p>
              ) : null}
              {s.status === "accepted" || s.status === "edited" ? (
                <p className="text-sm">
                  {s.outcome ? m.outcomes[s.outcome] : m.noOutcome}
                </p>
              ) : null}
              {s.status === "proposed" ? (
                <form action={decideAction} className="flex flex-col gap-2">
                  {hidden}
                  <input type="hidden" name="suggestionId" value={s.id} />
                  <fieldset className="flex flex-wrap gap-3">
                    <legend className="text-sm">{m.decision}</legend>
                    {(["accept", "edit", "reject"] as const).map((d) => (
                      <label
                        key={d}
                        className="flex min-h-11 items-center gap-2"
                      >
                        <input
                          type="radio"
                          name="decision"
                          value={d}
                          required
                        />
                        {m[d]}
                      </label>
                    ))}
                  </fieldset>
                  <label className="flex flex-col gap-1 text-sm">
                    {m.insteadStep}
                    <select name="stepId" className={field} defaultValue="">
                      <option value="">—</option>
                      {found.steps
                        .filter((x) => x.id !== s.step.id)
                        .map((x) => (
                          <option key={x.id} value={x.id}>
                            {m.kinds[x.kind]}: {x.activityTitle}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-sm">
                    {m.otherReason}
                    <select
                      name="otherReason"
                      className={field}
                      defaultValue=""
                    >
                      <option value="">{m.notOther}</option>
                      {OTHER_EXPLANATIONS.map((o) => (
                        <option key={o} value={o}>
                          {m.others[o]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-sm">
                    {m.note}
                    <input name="note" maxLength={300} className={field} />
                  </label>
                  <button type="submit" className={button}>
                    {m.decide}
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
