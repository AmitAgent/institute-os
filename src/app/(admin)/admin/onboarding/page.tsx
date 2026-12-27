import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { ONBOARDING_CONFIRM_STEPS } from "@/lib/db/schema/growth";
import { messages } from "@/lib/messages";
import { getOnboarding, ONBOARDING_LINKS } from "@/modules/growth";
import { requirePermission } from "@/modules/identity-access/context";
import { confirmStepAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.onboarding;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));
const day = (d: Date) =>
  d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/** Getting started (Phase 66, ADR-0071): the owner's checklist for a new institute. */
export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const access = await requirePermission("features.manage");
  const [view, query] = await Promise.all([
    getOnboarding(getDb(), access),
    searchParams,
  ]);
  const p = view.profile;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        title={m.title}
        description={
          <div className="flex flex-col gap-1">
            <p>{m.intro}</p>
            <p className="font-medium">
              {fill(m.progress, {
                done: view.doneCount,
                total: view.steps.length,
              })}
            </p>
            <p className="text-sm text-ink-muted">
              {p
                ? fill(m.profile, {
                    preset: p.presetName,
                    version: p.presetVersion,
                    board: p.board,
                    languages: p.languages
                      .map((l) => (l === "hi" ? "हिन्दी" : "English"))
                      .join(", "),
                  })
                : m.noProfile}
            </p>
          </div>
        }
      />
      {query.saved ? <Alert variant="success">{m.saved}</Alert> : null}
      {query.error ? <Alert variant="warning">{m.noteNeeded}</Alert> : null}
      <ol className="flex flex-col gap-3">
        {view.steps.map((s) => {
          const info = m.steps[s.step];
          const manual = (
            ONBOARDING_CONFIRM_STEPS as readonly string[]
          ).includes(s.step);
          return (
            <li
              key={s.step}
              id={s.step}
              className="flex flex-col gap-2 rounded-control border border-line p-3 bg-surface"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-badge px-2 py-0.5 text-sm font-medium ${s.done ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}
                >
                  {s.done ? m.done : m.todo}
                </span>
                <h2 className="text-lg font-semibold">{info.name}</h2>
              </div>
              <p className="text-ink-muted">{info.hint}</p>
              {s.count !== null ? (
                <p className="text-sm">{fill(m.counted, { count: s.count })}</p>
              ) : null}
              {s.confirmation ? (
                <p className="text-sm">
                  {fill(m.confirmedBy, {
                    by: s.confirmation.by,
                    date: day(s.confirmation.at),
                    note: s.confirmation.note,
                  })}
                </p>
              ) : null}
              {manual ? (
                <form
                  action={confirmStepAction}
                  className="flex flex-wrap items-end gap-2"
                >
                  <input type="hidden" name="step" value={s.step} />
                  <label className="flex grow flex-col gap-1">
                    <span className="text-sm font-medium">
                      {m.confirmLabel}
                    </span>
                    <input
                      name="note"
                      required
                      minLength={5}
                      maxLength={300}
                      aria-invalid={query.error === s.step || undefined}
                      className="min-h-11 rounded-control border border-line-strong px-2 bg-surface"
                    />
                  </label>
                  <Button type="submit">{m.confirm}</Button>
                </form>
              ) : (
                <Link
                  href={ONBOARDING_LINKS[s.step]}
                  className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
                >
                  {m.open}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
