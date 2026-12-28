"use client";
import { useId } from "react";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import type { ReminderInterval } from "@/lib/db/schema/notifications";
import { messages } from "@/lib/messages";

const m = messages.messageCentre;

type Event = keyof typeof m.events;
type Channel = keyof typeof m.channels;
const EVENTS = Object.keys(m.events) as Event[];
const CHANNELS = Object.keys(m.channels) as Channel[];

/** The institute's switches and quiet hours (Phase 26A). One checkbox per event and channel. */
export function NotificationSettingsForm({
  action,
  current,
}: {
  action: FormAction;
  current: {
    quietHoursStart: string;
    quietHoursEnd: string;
    absenceMode: "off" | "button" | "auto";
    switches: Record<Event, Record<Channel, boolean>>;
  };
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveSettings}
      pendingLabel={m.savingSettings}
      className="flex max-w-2xl flex-col gap-6"
    >
      {(state) => (
        <>
          {EVENTS.map((event) => (
            <fieldset key={event} className="flex flex-col gap-1">
              <legend className="mb-1 font-semibold">{m.events[event]}</legend>
              {event === "absence" ? (
                <p className="text-sm text-ink-muted">{m.absenceHint}</p>
              ) : null}
              {event === "class_cover" ? (
                <p className="text-sm text-ink-muted">{m.classCoverHint}</p>
              ) : null}
              {event === "reminder" ? (
                <p className="text-sm text-ink-muted">{m.reminderHint}</p>
              ) : null}
              <div className="flex flex-wrap gap-x-6">
                {CHANNELS.map((channel) => (
                  <label
                    key={channel}
                    className="flex min-h-11 items-center gap-3"
                  >
                    <input
                      type="checkbox"
                      name={`sw.${event}.${channel}`}
                      defaultChecked={current.switches[event][channel]}
                      className="h-5 w-5"
                    />
                    {m.channels[channel]}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 font-semibold">
              {m.absenceModeHeading}
            </legend>
            <p className="text-sm text-ink-muted">{m.absenceModeHint}</p>
            {(["off", "button", "auto"] as const).map((mode) => (
              <label key={mode} className="flex min-h-11 items-center gap-3">
                <input
                  type="radio"
                  name="absenceMode"
                  value={mode}
                  defaultChecked={
                    fieldValue(state, "absenceMode", current.absenceMode) ===
                    mode
                  }
                  className="h-5 w-5"
                />
                {m.absenceModes[mode]}
              </label>
            ))}
          </fieldset>
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 font-semibold">{m.quietHeading}</legend>
            <p className="text-sm text-ink-muted">{m.quietHint}</p>
            <div className="flex flex-wrap gap-4">
              <FormField
                label={m.quietStart}
                name="quietHoursStart"
                type="time"
                required
                defaultValue={fieldValue(
                  state,
                  "quietHoursStart",
                  current.quietHoursStart,
                )}
                error={fieldError(state, "quietHoursStart")}
              />
              <FormField
                label={m.quietEnd}
                name="quietHoursEnd"
                type="time"
                required
                defaultValue={fieldValue(
                  state,
                  "quietHoursEnd",
                  current.quietHoursEnd,
                )}
                error={fieldError(state, "quietHoursEnd")}
              />
            </div>
          </fieldset>
        </>
      )}
    </ActionForm>
  );
}

/** Record a guardian's opt-out, from the guardian page (Phase 26A). */
export function OptOutForm({
  action,
  guardianId,
}: {
  action: FormAction;
  guardianId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.recordOptOut}
      pendingLabel={m.recordingOptOut}
      variant="danger"
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <input type="hidden" name="guardianId" value={guardianId} />
          <label className="flex flex-col gap-1">
            <span className="font-medium">{m.optOutChannel}</span>
            <select
              name="channel"
              defaultValue={fieldValue(state, "channel", "all")}
              className="min-h-11 rounded-control border border-line-strong px-3 bg-surface"
            >
              <option value="all">{m.allChannels}</option>
              {CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {m.channels[c]}
                </option>
              ))}
            </select>
          </label>
          <FormField
            label={m.optOutReason}
            hint={m.optOutReasonHint}
            name="reason"
            maxLength={300}
            defaultValue={fieldValue(state, "reason", "")}
            error={fieldError(state, "reason")}
          />
        </>
      )}
    </ActionForm>
  );
}

export function WithdrawOptOutForm({
  action,
  optOutId,
}: {
  action: FormAction;
  optOutId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.withdraw}
      pendingLabel={m.withdrawing}
      variant="secondary"
      className="flex flex-col gap-2"
    >
      {() => <input type="hidden" name="optOutId" value={optOutId} />}
    </ActionForm>
  );
}

/** Approve or withdraw approval of fee reminders (Phase 26B, owner). */
export function RemindersApprovalForm({
  action,
  approved,
}: {
  action: FormAction;
  approved: boolean;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={approved ? m.withdrawReminders : m.approveReminders}
      pendingLabel={approved ? m.withdrawingReminders : m.approvingReminders}
      variant={approved ? "secondary" : "primary"}
      className="flex flex-col gap-2"
    >
      {() => (
        <input type="hidden" name="approved" value={approved ? "no" : "yes"} />
      )}
    </ActionForm>
  );
}

/** How often unpaid bills are reminded, and when the first reminder goes (Phase 110). */
export function ReminderTimingForm({
  action,
  every,
  firstAfterDays,
}: {
  action: FormAction;
  every: ReminderInterval;
  firstAfterDays: number;
}) {
  const id = useId();
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveTiming}
      pendingLabel={m.savingTiming}
      variant="secondary"
      className="flex max-w-sm flex-col gap-3"
    >
      {(state) => (
        <>
          <div className="flex flex-col gap-1">
            <label htmlFor={id} className="text-sm font-medium text-ink">
              {m.reminderEvery}
            </label>
            <select
              id={id}
              name="every"
              defaultValue={fieldValue(state, "every", every)}
              className="min-h-11 w-full rounded-control border border-line-strong bg-surface px-3 text-base text-ink"
            >
              {(
                Object.entries(m.reminderIntervals) as [
                  ReminderInterval,
                  string,
                ][]
              ).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <FormField
            label={m.reminderFirst}
            hint={m.reminderFirstHint}
            name="firstAfterDays"
            type="number"
            inputMode="numeric"
            min={1}
            max={60}
            required
            defaultValue={fieldValue(
              state,
              "firstAfterDays",
              String(firstAfterDays),
            )}
            error={fieldError(state, "firstAfterDays")}
          />
        </>
      )}
    </ActionForm>
  );
}
