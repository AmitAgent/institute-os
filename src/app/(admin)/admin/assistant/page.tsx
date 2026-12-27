import { PageHeader } from "@/components/ui/page-header";
import { AssistantChat } from "@/components/assistant/assistant-chat";
import {
  AssistantBudgetForm,
  AssistantSettingsForm,
  RoleSettingsForm,
} from "@/components/assistant/budget-form";
import { Alert } from "@/components/ui/alert";
import { ConnectAi } from "@/components/assistant/connect-ai";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import {
  assistantReadiness,
  getAssistantUsage,
  listMyRecentQuestions,
  listQuestionRequests,
  loadAssistantSettings,
  loadRoleSettings,
} from "@/modules/assistant";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { listBranches } from "@/modules/organisation/service";
import { assignableStaff } from "@/modules/tasks-approvals";
import { sendAbsenceAlertsAction } from "../attendance/actions";
import { createTaskAction } from "../tasks/actions";
import {
  askAssistantAction,
  clearMyRecentAction,
  clearQuestionRequestsAction,
  pickAssistantAction,
  requestQuestionAction,
  setAssistantBudgetAction,
  setAssistantSettingsAction,
  setRoleSettingsAction,
} from "./actions";

export const dynamic = "force-dynamic";

const m = messages.assistant;
const usd = (micro: number) => (micro / 1_000_000).toFixed(2);

/**
 * Sir's personal assistant (Phase 48 ADR-0056, Phase 52 ADR-0060): questions in Hindi, English or Hinglish, answered
 * from the existing services with the person's own access. The owner sets the monthly budget and the switches here
 * and sees usage (never what was asked).
 */
export default async function AssistantPage() {
  const access = await requirePermission("assistant.use");
  const db = getDb();
  const canTask = can(access, "tasks.manage");
  const [staff, branches] = canTask
    ? await Promise.all([
        assignableStaff(db, access.tenantId, null),
        can(access, "branches.read") ? listBranches(db, access) : [],
      ])
    : [[], []];
  const owner = can(access, "assistant.manage") && hasAllBranches(access);
  const [usage, settings, requests, recent, roles, readiness] =
    await Promise.all([
      owner ? getAssistantUsage(db, access) : null,
      loadAssistantSettings(db, access.tenantId),
      owner ? listQuestionRequests(db, access) : [],
      listMyRecentQuestions(db, access),
      owner ? loadRoleSettings(db, access.tenantId) : null,
      assistantReadiness(db, access.tenantId),
    ]);
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageHeader
        title={m.title}
        description={
          <div className="flex flex-col gap-1">
            <p>{m.intro}</p>
            <p className="text-sm text-ink-muted">{m.privacy}</p>
          </div>
        }
      />
      {readiness === "ready" ? (
        <AssistantChat
          askAction={askAssistantAction}
          pickAction={pickAssistantAction}
          requestAction={requestQuestionAction}
          alertAction={
            can(access, "attendance.notify") ? sendAbsenceAlertsAction : null
          }
          taskAction={canTask ? createTaskAction : null}
          staff={staff.map((s) => ({ value: s.membershipId, label: s.name }))}
          branches={branches.map((b) => ({ value: b.id, label: b.name }))}
          recent={recent}
        />
      ) : owner ? (
        <ConnectAi why={readiness} />
      ) : (
        <Alert variant="info">{m.connect.others}</Alert>
      )}
      {recent.length ? (
        <form action={clearMyRecentAction}>
          <Button type="submit" variant="secondary">
            {m.clearRecent}
          </Button>
        </form>
      ) : null}
      {usage ? (
        <section
          aria-labelledby="budget-heading"
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          <h2 id="budget-heading" className="text-lg font-semibold">
            {m.budgetHeading}
          </h2>
          <p className="text-ink-muted">{m.budgetIntro}</p>
          <p>
            {usage.limitMicroUsd === null
              ? m.usageNoBudget
              : fill(m.usageLine, {
                  calls: usage.calls,
                  spent: usd(usage.spentMicroUsd),
                  limit: usd(usage.limitMicroUsd),
                })}
          </p>
          {usage.byTool.length > 0 ? (
            <div>
              <h3 className="font-medium">{m.toolsUsed}</h3>
              <ul className="list-disc pl-6">
                {usage.byTool.map((t) => (
                  <li key={t.tool}>
                    {t.tool}: {t.calls}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <AssistantBudgetForm
            action={setAssistantBudgetAction}
            usd={usage.limitMicroUsd === null ? "" : usd(usage.limitMicroUsd)}
          />
        </section>
      ) : null}
      {roles && usage ? (
        <section
          aria-labelledby="roles-heading"
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          <h2 id="roles-heading" className="text-lg font-semibold">
            {m.role.settingsHeading}
          </h2>
          <p className="text-ink-muted">{m.role.settingsIntro}</p>
          <Alert variant="warning">{m.role.consent}</Alert>
          <RoleSettingsForm action={setRoleSettingsAction} values={roles} />
          <p>
            {m.role.usage
              .replace("{teacher}", String(usage.byAudience.teacher))
              .replace("{student}", String(usage.byAudience.student))}
          </p>
        </section>
      ) : null}
      {owner ? (
        <section
          aria-labelledby="switches-heading"
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          <h2 id="switches-heading" className="text-lg font-semibold">
            {m.settingsHeading}
          </h2>
          <p className="text-ink-muted">{m.settingsIntro}</p>
          <AssistantSettingsForm
            action={setAssistantSettingsAction}
            values={settings}
          />
          <h3 className="mt-4 font-medium">{m.requestsHeading}</h3>
          {requests.length ? (
            <>
              <ul className="list-disc pl-6">
                {requests.map((r, i) => (
                  <li key={i} className="text-wrap-name">
                    {r.question}
                  </li>
                ))}
              </ul>
              <form action={clearQuestionRequestsAction}>
                <Button type="submit" variant="secondary">
                  {m.requestsClear}
                </Button>
              </form>
            </>
          ) : (
            <p>{m.requestsNone}</p>
          )}
        </section>
      ) : null}
    </div>
  );
}
