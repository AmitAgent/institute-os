import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import {
  NotificationSettingsForm,
  RemindersApprovalForm,
  ReminderTimingForm,
  WithdrawOptOutForm,
} from "@/components/messages/message-forms";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  getNotificationSettings,
  listOptOuts,
} from "@/modules/notifications/settings";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import {
  saveSettingsAction,
  saveReminderTimingAction,
  setRemindersApprovedAction,
  withdrawOptOutAction,
} from "./actions";

export const dynamic = "force-dynamic";

const m = messages.messageCentre;

/** Message centre (Phase 26A): the institute's switches and quiet hours, and opt-outs. */
export default async function MessagesPage() {
  const access = await requirePermission("messages.read");
  const timeZone = (await requireTenant()).settings.timezone;
  const db = getDb();
  const canManage = can(access, "messages.manage");
  const [settings, optOuts] = await Promise.all([
    getNotificationSettings(db, access),
    listOptOuts(db, access),
  ]);
  const remindersOn = (["whatsapp", "email"] as const).filter(
    (c) => settings.switches.reminder[c],
  );
  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <PageHeader
        title={m.title}
        description={m.intro}
        actions={
          <Link
            href="/admin/messages/history"
            className={buttonClass("secondary")}
          >
            {m.historyLink}
          </Link>
        }
      />

      <section
        aria-labelledby="settings-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="settings-heading" className="text-lg font-semibold">
          {m.settingsHeading}
        </h2>
        <p className="text-sm text-ink-muted">{m.settingsIntro}</p>
        {canManage ? (
          <NotificationSettingsForm
            action={saveSettingsAction}
            current={settings}
          />
        ) : (
          <>
            <Alert variant="info">{m.readOnly}</Alert>
            <Table
              caption={m.settingsHeading}
              headers={["", m.channels.whatsapp, m.channels.email]}
              emptyTitle=""
              rows={(Object.keys(m.events) as (keyof typeof m.events)[]).map(
                (event) => [
                  m.events[event],
                  settings.switches[event].whatsapp ? "✓" : "–",
                  settings.switches[event].email ? "✓" : "–",
                ],
              )}
            />
            <p className="text-sm">
              {m.quietHeading}: {settings.quietHoursStart}–
              {settings.quietHoursEnd}
            </p>
          </>
        )}
      </section>

      <section
        aria-labelledby="reminders-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="reminders-heading" className="text-lg font-semibold">
          {m.remindersHeading}
        </h2>
        {settings.remindersApprovedAt ? (
          <Alert variant="info">
            {(remindersOn.length > 0
              ? m.remindersApproved.replace(
                  "{channels}",
                  remindersOn.map((c) => m.channels[c]).join(", "),
                )
              : m.remindersApprovedNoChannel
            ).replace(
              "{date}",
              formatDate(settings.remindersApprovedAt, timeZone),
            )}
          </Alert>
        ) : (
          <Alert variant="info">{m.remindersOff}</Alert>
        )}
        <p className="text-sm text-ink-muted">{m.remindersWording}</p>
        {canManage ? (
          <ReminderTimingForm
            action={saveReminderTimingAction}
            every={settings.reminderEvery}
            firstAfterDays={settings.reminderFirstAfterDays}
          />
        ) : (
          <p>
            {fill(m.timingNow, {
              count: settings.reminderFirstAfterDays,
              every: messages.monthlyBills.every[settings.reminderEvery],
            })}
          </p>
        )}
        {canManage ? (
          <RemindersApprovalForm
            action={setRemindersApprovedAction}
            approved={settings.remindersApprovedAt !== null}
          />
        ) : null}
      </section>

      <section
        aria-labelledby="optouts-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="optouts-heading" className="text-lg font-semibold">
          {m.optOutsHeading}
        </h2>
        <p className="text-sm text-ink-muted">{m.optOutsIntro}</p>
        <Table
          caption={m.optOutsHeading}
          headers={[m.colGuardian, m.colChannel, m.colRecorded, m.colState]}
          emptyTitle={m.noOptOuts}
          rows={optOuts.map((o) => [
            <Link
              key="g"
              href={`/admin/guardians/${o.guardianId}`}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {o.guardianName}
            </Link>,
            o.channel === "all" ? m.allChannels : m.channels[o.channel],
            <span key="r" className="flex flex-col">
              <span>{formatDate(o.createdAt, timeZone)}</span>
              {o.reason ? (
                <span className="text-xs text-ink-muted">{o.reason}</span>
              ) : null}
            </span>,
            o.withdrawnAt ? (
              m.withdrawnOn.replace(
                "{date}",
                formatDate(o.withdrawnAt, timeZone),
              )
            ) : canManage ? (
              <span key="s" className="flex flex-col gap-1">
                <span>{m.live}</span>
                <WithdrawOptOutForm
                  action={withdrawOptOutAction}
                  optOutId={o.id}
                />
              </span>
            ) : (
              m.live
            ),
          ])}
        />
      </section>
    </div>
  );
}
