import { AssistantBudgetForm } from "@/components/assistant/budget-form";
import { AssistantChat } from "@/components/assistant/assistant-chat";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getAssistantUsage } from "@/modules/assistant";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { listBranches } from "@/modules/organisation/service";
import { assignableStaff } from "@/modules/tasks-approvals";
import { sendAbsenceAlertsAction } from "../attendance/actions";
import { createTaskAction } from "../tasks/actions";
import { askAssistantAction, setAssistantBudgetAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.assistant;
const usd = (micro: number) => (micro / 1_000_000).toFixed(2);

/**
 * The AI Institute Assistant (Phase 48, ADR-0056): questions in Hindi or English, answered from the existing services
 * with the person's own access. The owner sets the monthly budget here and sees usage (never what was asked).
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
  const usage =
    can(access, "assistant.manage") && hasAllBranches(access)
      ? await getAssistantUsage(db, access)
      : null;
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
        <p className="text-sm text-slate-700">{m.privacy}</p>
      </div>
      <AssistantChat
        askAction={askAssistantAction}
        alertAction={sendAbsenceAlertsAction}
        taskAction={canTask ? createTaskAction : null}
        staff={staff.map((s) => ({ value: s.membershipId, label: s.name }))}
        branches={branches.map((b) => ({ value: b.id, label: b.name }))}
      />
      {usage ? (
        <section
          aria-labelledby="budget-heading"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="budget-heading" className="text-xl font-semibold">
            {m.budgetHeading}
          </h2>
          <p className="text-slate-700">{m.budgetIntro}</p>
          <p>
            {usage.limitMicroUsd === null
              ? m.usageNoBudget
              : m.usageLine
                  .replace("{calls}", String(usage.calls))
                  .replace("{spent}", usd(usage.spentMicroUsd))
                  .replace("{limit}", usd(usage.limitMicroUsd))}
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
    </div>
  );
}
