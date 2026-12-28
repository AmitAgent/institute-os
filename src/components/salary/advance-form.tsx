"use client";
import { PaymentFields } from "@/components/salary/salary-run";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.salary.advance;

/** Give an advance: the amount, how it is taken back, and how it was paid. */
export function AdvanceForm({
  action,
  staffId,
  idempotencyKey,
  today,
}: {
  action: FormAction;
  staffId: string;
  idempotencyKey: string;
  today: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.give}
      pendingLabel={messages.salary.run.paying}
      variant="secondary"
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <input type="hidden" name="staffId" value={staffId} />
          <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
          {(["amount", "instalment"] as const).map((name) => (
            <FormField
              key={name}
              label={m[name]}
              name={name}
              inputMode="decimal"
              autoComplete="off"
              required
              maxLength={20}
              defaultValue={fieldValue(state, name, "")}
              error={fieldError(state, name)}
            />
          ))}
          <FormField
            label={m.firstMonth}
            name="firstMonth"
            type="month"
            required
            defaultValue={fieldValue(state, "firstMonth", today.slice(0, 7))}
            error={fieldError(state, "firstMonth")}
          />
          <PaymentFields state={state} today={today} dayLabel={m.givenOn} />
        </>
      )}
    </ActionForm>
  );
}
