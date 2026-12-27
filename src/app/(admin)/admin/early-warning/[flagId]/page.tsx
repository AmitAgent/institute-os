import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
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
      <PageHeader
        back={{ href: "/admin/early-warning", label: m.title }}
        title={
          <>
            {flag.studentName} · {m.kinds[flag.kind]}
          </>
        }
      />
      <Link
        href={`/admin/students/${flag.studentId}`}
        className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
      >
        {m.openStudent}
      </Link>
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      <section aria-labelledby="evidence" className="flex flex-col gap-2">
        <h2 id="evidence" className="text-lg font-semibold">
          {m.evidenceTitle}
        </h2>
        <p className="text-sm text-ink-muted">
          {m.raisedOn.replace("{day}", flag.raisedOn)}
        </p>
        <EarlyWarningEvidenceText evidence={flag.evidence} />
      </section>
      <section aria-labelledby="review" className="flex flex-col gap-2">
        <h2 id="review" className="text-lg font-semibold">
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
                className="rounded-control border border-line-strong p-2 bg-surface"
              />
            </label>
            <button
              type="submit"
              className={buttonClass("secondary", "self-start")}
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
