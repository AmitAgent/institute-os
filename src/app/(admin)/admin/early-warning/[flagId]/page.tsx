import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { EarlyWarningEvidenceText } from "@/components/students/early-warning-evidence";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { getFlag } from "@/modules/students/early-warning";
import { reviewFlagAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.earlyWarning;

/** One early-warning flag: its evidence and the review (Phase 74). */
export default async function EarlyWarningFlagPage({
  params,
  searchParams,
}: {
  params: Promise<{ flagId: string }>;
  searchParams: Promise<{ outcome?: string }>;
}) {
  const access = await requirePermission("early_warning.review");
  const { flagId } = await params;
  const { outcome } = await searchParams;
  const flag = await getFlag(getDb(), access, flagId);
  if (!flag) notFound();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/early-warning"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.title}
      </Link>
      <h1 className="text-wrap-name text-2xl font-semibold">
        {flag.studentName} · {m.kinds[flag.kind]}
      </h1>
      <Link
        href={`/admin/students/${flag.studentId}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.openStudent}
      </Link>
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      <section aria-labelledby="evidence" className="flex flex-col gap-2">
        <h2 id="evidence" className="text-xl font-semibold">
          {m.evidenceTitle}
        </h2>
        <p className="text-sm text-slate-700">
          {m.raisedOn.replace("{day}", flag.raisedOn)}
        </p>
        <EarlyWarningEvidenceText evidence={flag.evidence} />
      </section>
      <section aria-labelledby="review" className="flex flex-col gap-2">
        <h2 id="review" className="text-xl font-semibold">
          {m.reviewTitle}
        </h2>
        {flag.status === "open" ? (
          <form action={reviewFlagAction} className="flex flex-col gap-4">
            <input type="hidden" name="flagId" value={flag.id} />
            <fieldset className="flex flex-col gap-2">
              <legend className="font-medium">{m.outcome}</legend>
              {(["action_taken", "no_action", "dismissed"] as const).map(
                (o) => (
                  <label key={o} className="flex min-h-11 items-center gap-2">
                    <input
                      type="radio"
                      name="outcome"
                      value={o}
                      required
                      className="h-5 w-5"
                    />
                    {m.outcomes[o]}
                  </label>
                ),
              )}
            </fieldset>
            <label className="flex flex-col gap-1">
              {m.note}
              <textarea
                name="note"
                maxLength={500}
                rows={3}
                className="rounded-md border border-slate-400 p-2"
              />
            </label>
            <button
              type="submit"
              className="min-h-11 self-start rounded-md border border-slate-500 px-4 font-medium"
            >
              {m.save}
            </button>
          </form>
        ) : (
          <p>
            {m.reviewed
              .replace("{status}", m.statuses[flag.status])
              .replace("{note}", flag.reviewNote ?? "")}
          </p>
        )}
      </section>
    </div>
  );
}
