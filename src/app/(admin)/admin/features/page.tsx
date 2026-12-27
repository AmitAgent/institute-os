import { PageHeader } from "@/components/ui/page-header";
import {
  EducationBudgetForm,
  FeatureToggleForm,
} from "@/components/operations/feature-forms";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { assistantReadiness } from "@/modules/assistant";
import { getInstituteHealth, listFeatureFlags } from "@/modules/operations";
import { getEducationAiUsage } from "@/modules/education/ai";
import { setEducationBudgetAction, setFeatureAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.features;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));
const dateTime = (d: Date) =>
  new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(d);

/**
 * Features and system health (Phase 58, ADR-0063): the owner switches education features on or off and sees whether
 * background jobs run for the institute. Owner only (`features.manage`).
 */
export default async function FeaturesPage() {
  const access = await requirePermission("features.manage");
  const db = getDb();
  const [flags, health, budget, assistant] = await Promise.all([
    listFeatureFlags(db, access),
    getInstituteHealth(db, access),
    getEducationAiUsage(db, access),
    assistantReadiness(db, access.tenantId),
  ]);
  const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(2)}`;
  const enabled = new Map(flags.map((f) => [f.key, f.enabled]));
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageHeader title={m.title} description={m.intro} />

      <section aria-labelledby="health" className="flex flex-col gap-2">
        <h2 id="health" className="text-lg font-semibold">
          {m.healthHeading}
        </h2>
        {health.alerts.length === 0 ? (
          <Alert variant="success">{m.healthOk}</Alert>
        ) : (
          health.alerts.map((a) => (
            <Alert key={a.code} variant="warning">
              {a.message}
            </Alert>
          ))
        )}
        <p className="text-sm text-ink-muted">
          {health.backgroundLastRunMinutesAgo === null
            ? m.neverRun
            : fill(m.lastRun, {
                minutes: health.backgroundLastRunMinutesAgo,
              })}{" "}
          {fill(m.queue, {
            overdue: health.queue.overdue,
            failed: health.queue.failedLast24h,
          })}
        </p>
      </section>

      {/* Phase 99: the way to the assistant's settings while its menu item is hidden. */}
      <Card
        title={
          <span className="flex flex-wrap items-center gap-2">
            {m.assistantHeading}
            <Badge tone={assistant === "ready" ? "success" : "neutral"}>
              {assistant === "ready" ? m.on : m.off}
            </Badge>
          </span>
        }
        description={m.assistant[assistant]}
        aside={
          <ButtonLink href="/admin/assistant" variant="secondary">
            {m.assistantOpen}
          </ButtonLink>
        }
      />

      <section aria-labelledby="flags" className="flex flex-col gap-3">
        <h2 id="flags" className="text-lg font-semibold">
          {m.flagsHeading}
        </h2>
        <Alert variant="info">{m.gateWarning}</Alert>
        <ul className="flex flex-col gap-3">
          {flags.map((flag) => {
            const text = m.flags[flag.key];
            const blocked =
              !flag.enabled && flag.requires && !enabled.get(flag.requires);
            return (
              <li
                key={flag.key}
                className="flex flex-col gap-2 rounded-control border border-line p-4 bg-surface"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{text.name}</span>
                  <span
                    className={`rounded-badge px-2 py-0.5 text-xs font-medium ${
                      flag.enabled
                        ? "bg-success-soft text-success"
                        : "bg-sunken text-ink"
                    }`}
                  >
                    {flag.enabled ? m.on : m.off}
                  </span>
                </div>
                <p className="text-sm text-ink-muted">{text.about}</p>
                <p className="text-xs text-ink-muted">
                  {flag.changedAt && flag.changedByName
                    ? fill(m.changedBy, {
                        name: flag.changedByName,
                        date: dateTime(flag.changedAt),
                      })
                    : m.neverChanged}
                </p>
                {blocked ? (
                  <p className="text-sm text-ink-muted">
                    {fill(m.needs, { base: m.flags[flag.requires!].name })}
                  </p>
                ) : (
                  <FeatureToggleForm
                    action={setFeatureAction}
                    flagKey={flag.key}
                    enabled={flag.enabled}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="budget" className="flex flex-col gap-2">
        <h2 id="budget" className="text-lg font-semibold">
          {m.budgetHeading}
        </h2>
        <p className="text-sm text-ink-muted">{m.budgetIntro}</p>
        <p>
          {budget.limitMicroUsd === null
            ? m.budgetNone
            : fill(m.budgetLine, {
                spent: usd(budget.spentMicroUsd),
                limit: usd(budget.limitMicroUsd),
                calls: budget.calls,
              })}
        </p>
        <EducationBudgetForm
          action={setEducationBudgetAction}
          usd={
            budget.limitMicroUsd === null
              ? "0"
              : String(budget.limitMicroUsd / 1_000_000)
          }
        />
      </section>
    </div>
  );
}
