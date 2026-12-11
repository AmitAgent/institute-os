"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.fees;

/** Make (or open) the invoice for one fee account and month. The month defaults to this month. */
export function GenerateInvoiceForm({
  action,
  feeAccountId,
  currentPeriod,
}: {
  action: FormAction;
  feeAccountId: string;
  currentPeriod: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.generateSubmit}
      pendingLabel={m.generating}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <input type="hidden" name="feeAccountId" value={feeAccountId} />
          <FormField
            label={m.generateMonth}
            hint={m.generateMonthHint}
            name="period"
            type="month"
            required
            defaultValue={fieldValue(state, "period", currentPeriod)}
            error={fieldError(state, "period")}
          />
        </>
      )}
    </ActionForm>
  );
}

/** Cancel an invoice with a required reason. */
export function CancelInvoiceForm({
  action,
  invoiceId,
}: {
  action: FormAction;
  invoiceId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.cancelSubmit}
      pendingLabel={m.cancelling}
      variant="danger"
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <input type="hidden" name="invoiceId" value={invoiceId} />
          <FormField
            label={m.cancelReason}
            hint={m.cancelReasonHint}
            name="reason"
            autoComplete="off"
            required
            minLength={3}
            maxLength={500}
            defaultValue={fieldValue(state, "reason", "")}
            error={fieldError(state, "reason")}
          />
        </>
      )}
    </ActionForm>
  );
}
