"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.features;

/** One button that switches a feature to the other state. */
export function FeatureToggleForm({
  action,
  flagKey,
  enabled,
}: {
  action: FormAction;
  flagKey: string;
  enabled: boolean;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={enabled ? m.switchOff : m.switchOn}
      pendingLabel={m.switching}
      variant={enabled ? "secondary" : "primary"}
      className="flex flex-col gap-2"
    >
      <input type="hidden" name="key" value={flagKey} />
      <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
    </ActionForm>
  );
}

/** The monthly education AI limit in US dollars. */
export function EducationBudgetForm({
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
      className="flex max-w-xs flex-col gap-2"
    >
      {(state) => (
        <FormField
          label={m.budgetLabel}
          name="usd"
          type="number"
          min={0}
          max={1000}
          step="0.01"
          inputMode="decimal"
          defaultValue={fieldValue(state, "usd", usd)}
          error={fieldError(state, "usd")}
        />
      )}
    </ActionForm>
  );
}
