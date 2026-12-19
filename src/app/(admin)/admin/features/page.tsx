import { FeatureToggleForm } from "@/components/operations/feature-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { getInstituteHealth, listFeatureFlags } from "@/modules/operations";
import { setFeatureAction } from "./actions";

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
  const [flags, health] = await Promise.all([
    listFeatureFlags(db, access),
    getInstituteHealth(db, access),
  ]);
  const enabled = new Map(flags.map((f) => [f.key, f.enabled]));
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>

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
        <p className="text-sm text-slate-700">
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
                className="flex flex-col gap-2 rounded-md border border-slate-300 p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{text.name}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                      flag.enabled
                        ? "bg-green-100 text-green-900"
                        : "bg-slate-100 text-slate-900"
                    }`}
                  >
                    {flag.enabled ? m.on : m.off}
                  </span>
                </div>
                <p className="text-sm text-slate-700">{text.about}</p>
                <p className="text-xs text-slate-700">
                  {flag.changedAt && flag.changedByName
                    ? fill(m.changedBy, {
                        name: flag.changedByName,
                        date: dateTime(flag.changedAt),
                      })
                    : m.neverChanged}
                </p>
                {blocked ? (
                  <p className="text-sm text-slate-700">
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
    </div>
  );
}
