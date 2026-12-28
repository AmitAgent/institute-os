import {
  AutomationForm,
  MonthlyBills,
} from "@/components/finance/monthly-bills";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import {
  canAutomateBilling,
  formatDay,
  formatPaise,
  formatPeriod,
  getBillingAutomation,
  listBillingRuns,
  previewMonth,
  todayInInstitute,
} from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { getNotificationSettings } from "@/modules/notifications/settings";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import {
  generateBillsAction,
  previewMonthAction,
  repairAccountsAction,
  saveAutomationAction,
} from "./actions";

const m = messages.monthlyBills;

/** Billing a whole month: by button, or automatically (Phase 110, ADR-0106). */
export default async function MonthlyBillsPage() {
  const access = await requirePermission("fees.read");
  const db = getDb();
  const month = (await todayInInstitute(db, access.tenantId)).slice(0, 7);
  const [first, automation, runs, reminders] = await Promise.all([
    previewMonth(db, access, month),
    getBillingAutomation(db, access),
    listBillingRuns(db, access),
    can(access, "messages.read") ? getNotificationSettings(db, access) : null,
  ]);
  const { timezone } = (await requireTenant()).settings;
  const remindersOn =
    reminders?.remindersApprovedAt &&
    Object.values(reminders.switches.reminder).some(Boolean);

  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        back={{ href: "/admin/fees", label: messages.fees.backToFees }}
        title={m.title}
        description={m.intro}
      />
      {!hasAllBranches(access) ? (
        <Alert variant="info">{messages.fees.limitedNote}</Alert>
      ) : null}
      <MonthlyBills
        first={first}
        canMake={can(access, "fees.manage")}
        canAddFee={can(access, "fees.configure")}
        preview={previewMonthAction}
        generate={generateBillsAction}
        repair={repairAccountsAction}
      />

      <Card title={m.autoHeading} description={m.autoIntro}>
        <Alert variant={automation.nextOn ? "success" : "info"}>
          {automation.nextOn
            ? fill(m.autoOn, { date: formatDay(automation.nextOn) })
            : m.autoOff}
        </Alert>
        {canAutomateBilling(access) ? (
          <AutomationForm
            action={saveAutomationAction}
            automatic={automation.automatic}
            billingDay={automation.billingDay}
          />
        ) : (
          <p className="text-sm text-ink-muted">{m.ownerOnly}</p>
        )}
      </Card>

      {reminders ? (
        <Card title={m.remindersHeading}>
          <p>
            {remindersOn
              ? fill(m.remindersOn, {
                  count: reminders.reminderFirstAfterDays,
                  every: m.every[reminders.reminderEvery],
                })
              : m.remindersOff}
          </p>
          <ButtonLink
            variant="secondary"
            href="/admin/messages"
            className="self-start"
          >
            {m.remindersLink}
          </ButtonLink>
        </Card>
      ) : null}

      {hasAllBranches(access) ? (
        <Card title={m.runsHeading}>
          <DataTable
            caption={m.runsHeading}
            headers={[
              m.colMonth,
              m.colHow,
              m.colBills,
              m.colTotal,
              m.colNotes,
              m.colWhen,
            ]}
            emptyTitle={m.noRuns}
            rows={runs.map((run) => [
              formatPeriod(run.period),
              run.kind === "automatic"
                ? m.automatic
                : fill(m.byHand, { name: run.startedByName }),
              run.invoices.toLocaleString("en-IN"),
              <span key="t" className="num whitespace-nowrap">
                {formatPaise(run.totalPaise)}
              </span>,
              (
                [
                  [m.runOpened, run.accountsOpened],
                  [m.runNoAccount, run.noAccount],
                  [m.runNoFee, run.noFee],
                  [m.runConflicts, run.conflicts],
                ] as const
              )
                .filter(([, count]) => count > 0)
                .map(([text, count]) => fill(text, { count }))
                .join(". ") || "–",
              formatDate(run.createdAt, timezone),
            ])}
          />
        </Card>
      ) : null}
    </div>
  );
}
