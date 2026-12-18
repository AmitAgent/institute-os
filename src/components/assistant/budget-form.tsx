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
