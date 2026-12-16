import Link from "next/link";
import {
  AutopilotSettingsForm,
  ButtonForm,
  EnableAutopilotForm,
} from "@/components/carryon/content-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  AUTOPILOT_CATEGORIES,
  CarryonError,
  formatMicroUsd,
  formatWhen,
  getAutopilot,
} from "@/modules/ai-carryon";
import { can } from "@/modules/identity-access/policy";
import { requirePermission } from "@/modules/identity-access/context";
import { requireTenant } from "@/modules/tenancy/current";
import {
  approveRunAction,
  disableAutopilotAction,
  enableAutopilotAction,
  retryRunAction,
  saveAutopilotAction,
  skipRunAction,
} from "./actions";

export const dynamic = "force-dynamic";

const a = messages.carryon.autopilot;
const usd = (micro: number) => (micro / 1_000_000).toFixed(2);

/** The weekly AutoPilot (Phase 38): settings, on and off, and each week with its steps and approval. */
export default async function AutopilotPage() {
  const access = await requirePermission("carryon.read");
  const timeZone = (await requireTenant()).settings.timezone;
  const canManage = can(access, "carryon.manage");
  let view;
  try {
    view = await getAutopilot(getDb(), access);
  } catch (error) {
    if (error instanceof CarryonError && error.reason === "no_workspace")
      return (
        <div className="flex max-w-3xl flex-col gap-4">
          <h1 className="text-2xl font-semibold">{a.title}</h1>
          <Alert variant="info">{messages.carryon.errors.no_workspace}</Alert>
        </div>
      );
    throw error;
  }
  const s = view.settings;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div>
        <Link
          href="/admin/carryon"
          className="inline-flex min-h-11 items-center underline"
        >
          {messages.carryon.youtube.back}
        </Link>
        <h1 className="text-2xl font-semibold">{a.title}</h1>
        <p className="mt-1 text-slate-700">{a.intro}</p>
      </div>

      <section aria-labelledby="ap-status" className="flex flex-col gap-3">
        <h2 id="ap-status" className="text-xl font-semibold">
          {s.enabled ? a.statusOn : a.statusOff}
        </h2>
        <p className="text-sm">
          {a.spent
            .replace("{spent}", formatMicroUsd(view.monthSpentMicroUsd))
            .replace("{cap}", formatMicroUsd(s.monthBudgetMicroUsd))}
        </p>
        {canManage && s.enabled ? (
          <ButtonForm
            action={disableAutopilotAction}
            label={a.disable}
            pendingLabel={a.disabling}
            hidden={{}}
            variant="secondary"
          />
        ) : null}
        {canManage && !s.enabled && s.saved ? (
          <EnableAutopilotForm action={enableAutopilotAction} />
        ) : null}
      </section>

      {canManage ? (
        <section
          aria-labelledby="ap-settings"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="ap-settings" className="text-xl font-semibold">
            {a.settingsHeading}
          </h2>
          <AutopilotSettingsForm
            action={saveAutopilotAction}
            zone={timeZone}
            categories={AUTOPILOT_CATEGORIES}
            values={{
              weekday: s.weekday,
              publishTime: s.publishTime,
              format: s.format,
              language: s.language,
              topicCategories: s.topicCategories,
              audience: s.audience,
              visibility: s.visibility,
              runBudget: usd(s.runBudgetMicroUsd),
              monthBudget: usd(s.monthBudgetMicroUsd),
              productionCap: usd(s.productionCapMicroUsd),
              pauseFrom: s.pauseFrom ?? "",
              pauseUntil: s.pauseUntil ?? "",
            }}
          />
        </section>
      ) : null}

      <section
        aria-labelledby="ap-runs"
        className="flex flex-col gap-3 border-t border-slate-300 pt-4"
      >
        <h2 id="ap-runs" className="text-xl font-semibold">
          {a.runsHeading}
        </h2>
        {view.runs.length === 0 ? <p>{a.noRuns}</p> : null}
        <ul className="flex flex-col gap-3">
          {view.runs.map((r) => {
            const hidden = { runId: r.id };
            return (
              <li
                key={r.id}
                className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
              >
                <p className="font-medium">
                  {a.weekLine
                    .replace("{week}", r.week)
                    .replace("{when}", formatWhen(r.plannedFor, timeZone))
                    .replace("{state}", a.states[r.state])}
                </p>
                {r.topic ? <p className="break-words">{r.topic}</p> : null}
                {r.state === "failed" && r.errorCode ? (
                  <Alert variant="error">{`${a.stages[r.stage]}: ${a.failureCodes[r.errorCode] ?? r.errorCode}`}</Alert>
                ) : null}
                <p className="text-sm text-slate-700">
                  {a.costLine.replace("{cost}", formatMicroUsd(r.costMicroUsd))}
                </p>
                {r.script ? (
                  <details>
                    <summary className="min-h-11 cursor-pointer py-2">
                      {a.showScript}
                    </summary>
                    <pre className="whitespace-pre-wrap break-words rounded bg-slate-50 p-3 text-sm">
                      {r.script}
                    </pre>
                  </details>
                ) : null}
                {r.stages.length ? (
                  <details>
                    <summary className="min-h-11 cursor-pointer py-2">
                      {a.stagesHeading}
                    </summary>
                    <ol className="list-decimal pl-6 text-sm">
                      {r.stages.map((st, i) => (
                        <li key={i}>
                          {a.stages[st.stage]} · {a.outcomes[st.outcome]}
                          {st.errorCode
                            ? ` (${a.failureCodes[st.errorCode] ?? st.errorCode})`
                            : ""}{" "}
                          · {formatWhen(st.at, timeZone)}
                        </li>
                      ))}
                    </ol>
                  </details>
                ) : null}
                {r.projectId ? (
                  <Link
                    href={`/admin/carryon/content/${r.projectId}`}
                    className="inline-flex min-h-11 items-center underline"
                  >
                    {a.openProject}
                  </Link>
                ) : null}
                {canManage && r.state === "ready_for_approval" ? (
                  <>
                    {!r.projectApproved ? (
                      <p className="text-sm text-slate-700">{a.approveHint}</p>
                    ) : null}
                    <ButtonForm
                      action={approveRunAction}
                      label={a.approve}
                      pendingLabel={a.approving}
                      hidden={hidden}
                    />
                  </>
                ) : null}
                {canManage && r.state === "failed" && s.enabled ? (
                  <ButtonForm
                    action={retryRunAction}
                    label={a.retry}
                    pendingLabel={a.retrying}
                    hidden={hidden}
                  />
                ) : null}
                {canManage &&
                ["running", "failed", "ready_for_approval"].includes(
                  r.state,
                ) ? (
                  <ButtonForm
                    action={skipRunAction}
                    label={a.skip}
                    pendingLabel={a.skipping}
                    hidden={hidden}
                    variant="secondary"
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
