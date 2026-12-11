"use client";
import {
  ActionForm,
  fieldError,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.parentPortal;

export type PreferencesValues = {
  whatsappOptIn: boolean;
  smsOptIn: boolean;
  emailOptIn: boolean;
  noticesEnabled: boolean;
  attendanceEnabled: boolean;
  feesEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
};

function Box({
  name,
  label,
  checked,
}: {
  name: string;
  label: string;
  checked: boolean;
}) {
  return (
    <label className="flex min-h-11 items-center gap-3">
      <input
        type="checkbox"
        name={name}
        defaultChecked={checked}
        className="h-5 w-5"
      />
      {label}
    </label>
  );
}

/** The parent's own message preferences. Mobile first: one column, 44 px rows. */
export function PreferencesForm({
  action,
  current,
}: {
  action: FormAction;
  current: PreferencesValues;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.savePreferences}
      pendingLabel={m.savingPreferences}
      className="flex max-w-xl flex-col gap-5"
    >
      {(state) => (
        <>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 font-semibold">{m.channelsHeading}</legend>
            <Box
              name="whatsappOptIn"
              label={m.channelWhatsapp}
              checked={current.whatsappOptIn}
            />
            <Box
              name="smsOptIn"
              label={m.channelSms}
              checked={current.smsOptIn}
            />
            <Box
              name="emailOptIn"
              label={m.channelEmail}
              checked={current.emailOptIn}
            />
          </fieldset>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 font-semibold">{m.topicsHeading}</legend>
            <Box
              name="noticesEnabled"
              label={m.topicNotices}
              checked={current.noticesEnabled}
            />
            <Box
              name="attendanceEnabled"
              label={m.topicAttendance}
              checked={current.attendanceEnabled}
            />
            <Box
              name="feesEnabled"
              label={m.topicFees}
              checked={current.feesEnabled}
            />
          </fieldset>
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 font-semibold">{m.quietHeading}</legend>
            <p className="text-sm text-slate-700">{m.quietHint}</p>
            <div className="grid grid-cols-2 gap-3">
              <FormField
                label={m.quietStart}
                name="quietHoursStart"
                type="time"
                required
                defaultValue={current.quietHoursStart}
                error={fieldError(state, "quietHoursStart")}
              />
              <FormField
                label={m.quietEnd}
                name="quietHoursEnd"
                type="time"
                required
                defaultValue={current.quietHoursEnd}
                error={fieldError(state, "quietHoursEnd")}
              />
            </div>
          </fieldset>
        </>
      )}
    </ActionForm>
  );
}
