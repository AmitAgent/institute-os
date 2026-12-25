"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.assistant;

/** The owner's monthly limit for the assistant (Phase 48). The server checks `assistant.manage` and audits it. */
export function AssistantBudgetForm({
  action,
  usd,
}: {
  action: FormAction;
  usd: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.budgetSave}
      pendingLabel={m.budgetSaving}
      className="flex max-w-sm flex-col gap-4"
    >
      {(state) => (
        <FormField
          label={m.budgetLabel}
          name="usd"
          type="number"
          inputMode="decimal"
          min={0}
          max={1000}
          step="0.01"
          required
          defaultValue={fieldValue(state, "usd", usd)}
          error={fieldError(state, "usd")}
        />
      )}
    </ActionForm>
  );
}

/** The owner's assistant switches (Phase 52). Every switch starts off; the server audits each change. */
export function AssistantSettingsForm({
  action,
  values,
}: {
  action: FormAction;
  values: Record<keyof typeof m.settings, boolean>;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.settingsSave}
      pendingLabel={m.settingsSaving}
      className="flex max-w-2xl flex-col gap-3"
    >
      {() => (
        <fieldset className="flex flex-col gap-3">
          <legend className="sr-only">{m.settingsHeading}</legend>
          {(Object.keys(m.settings) as (keyof typeof m.settings)[]).map(
            (key) => (
              <label key={key} className="flex min-h-11 items-start gap-3">
                <input
                  type="checkbox"
                  name={key}
                  defaultChecked={values[key]}
                  className="mt-1 h-5 w-5"
                />
                <span>{m.settings[key]}</span>
              </label>
            ),
          )}
        </fieldset>
      )}
    </ActionForm>
  );
}

/** The teacher and student assistants (Phase 91, ADR-0100): both start off; the server audits each change. */
export function RoleSettingsForm({
  action,
  values,
}: {
  action: FormAction;
  values: {
    teacherAssistant: boolean;
    studentAssistant: boolean;
    roleDailyLimit: number;
  };
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.settingsSave}
      pendingLabel={m.settingsSaving}
      className="flex max-w-2xl flex-col gap-3"
    >
      {(state) => (
        <>
          <fieldset className="flex flex-col gap-3">
            <legend className="sr-only">{m.role.settingsHeading}</legend>
            {(["teacherAssistant", "studentAssistant"] as const).map((key) => (
              <label key={key} className="flex min-h-11 items-start gap-3">
                <input
                  type="checkbox"
                  name={key}
                  defaultChecked={values[key]}
                  className="mt-1 h-5 w-5"
                />
                <span>{m.role[key]}</span>
              </label>
            ))}
          </fieldset>
          <FormField
            label={m.role.dailyLimit}
            name="roleDailyLimit"
            type="number"
            inputMode="numeric"
            min={1}
            max={200}
            step="1"
            required
            defaultValue={fieldValue(
              state,
              "roleDailyLimit",
              String(values.roleDailyLimit),
            )}
            error={fieldError(state, "roleDailyLimit")}
          />
        </>
      )}
    </ActionForm>
  );
}
