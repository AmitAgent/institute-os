"use client";
import { useId } from "react";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.fees;

type Option = { value: string; label: string };

/**
 * Record a payment at one fee account. `idempotencyKey` was made by the server when it rendered the page, so a
 * double click or a resubmission records the payment once.
 */
export function RecordPaymentForm({
  action,
  feeAccountId,
  idempotencyKey,
  methods,
  today,
  amount = "",
}: {
  action: FormAction;
  feeAccountId: string;
  idempotencyKey: string;
  methods: Option[];
  today: string;
  /** Phase 52: the amount Sir said to the assistant; still checked and confirmed here. */
  amount?: string;
}) {
  const methodId = useId();
  return (
    <ActionForm
      action={action}
      submitLabel={m.recordSubmit}
      pendingLabel={m.recording}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => {
        const methodError = fieldError(state, "method");
        return (
          <>
            <input type="hidden" name="feeAccountId" value={feeAccountId} />
            <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
            <FormField
              label={m.recordAmount}
              hint={m.amountHint}
              name="amount"
              inputMode="decimal"
              autoComplete="off"
              required
              maxLength={20}
              defaultValue={fieldValue(state, "amount", amount)}
              error={fieldError(state, "amount")}
            />
            <div className="flex flex-col gap-1">
              <label
                htmlFor={methodId}
                className="text-sm font-medium text-slate-900"
              >
                {m.recordMethod}
              </label>
              <select
                id={methodId}
                name="method"
                required
                defaultValue={fieldValue(state, "method", "")}
                aria-invalid={methodError ? true : undefined}
                aria-describedby={methodError ? `${methodId}-error` : undefined}
                className="min-h-11 rounded-md border border-slate-500 bg-white px-3 text-base text-slate-900"
              >
                <option value="">{m.chooseMethod}</option>
                {methods.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              {methodError ? (
                <p
                  id={`${methodId}-error`}
                  className="text-sm font-medium text-red-800"
                >
                  {methodError}
                </p>
              ) : null}
            </div>
            <FormField
              label={m.recordReference}
              hint={m.recordReferenceHint}
              name="reference"
              autoComplete="off"
              maxLength={100}
              defaultValue={fieldValue(state, "reference", "")}
              error={fieldError(state, "reference")}
            />
            <FormField
              label={m.recordReceivedOn}
              hint={m.recordReceivedOnHint}
              name="receivedOn"
              type="date"
              required
              max={today}
              defaultValue={fieldValue(state, "receivedOn", today)}
              error={fieldError(state, "receivedOn")}
            />
            <FormField
              label={m.recordNote}
              name="note"
              autoComplete="off"
              maxLength={500}
              defaultValue={fieldValue(state, "note", "")}
              error={fieldError(state, "note")}
            />
          </>
        );
      }}
    </ActionForm>
  );
}

/** Allocate an amount of a payment to one invoice. */
export function AllocateForm({
  action,
  paymentId,
  invoiceId,
  invoiceNumber,
  idempotencyKey,
  suggested,
}: {
  action: FormAction;
  paymentId: string;
  invoiceId: string;
  invoiceNumber: string;
  idempotencyKey: string;
  /** Rupee text to start with: the smaller of what is owed and what is left. */
  suggested: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.allocateSubmit}
      pendingLabel={m.allocating}
      variant="secondary"
      className="flex flex-wrap items-end gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="paymentId" value={paymentId} />
          <input type="hidden" name="invoiceId" value={invoiceId} />
          <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
          <FormField
            label={m.allocateAmount.replace("{number}", invoiceNumber)}
            name="amount"
            inputMode="decimal"
            autoComplete="off"
            required
            maxLength={20}
            defaultValue={fieldValue(state, "amount", suggested)}
            error={fieldError(state, "amount")}
          />
        </>
      )}
    </ActionForm>
  );
}

/** Allocate what is left of a payment, oldest invoice first. */
export function AllocateOldestFirstForm({
  action,
  paymentId,
  idempotencyKey,
}: {
  action: FormAction;
  paymentId: string;
  idempotencyKey: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.allocateOldestSubmit}
      pendingLabel={m.allocating}
      className="flex max-w-xl flex-col gap-2"
    >
      <input type="hidden" name="paymentId" value={paymentId} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <p className="text-sm text-slate-700">{m.allocateOldestHint}</p>
    </ActionForm>
  );
}

/** Reverse a payment, or (with `allocationId`) one allocation, with a required reason. */
export function ReverseForm({
  action,
  paymentId,
  allocationId,
}: {
  action: FormAction;
  paymentId?: string;
  allocationId?: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={allocationId ? m.reverseAllocationSubmit : m.reverseSubmit}
      pendingLabel={m.reversing}
      variant="danger"
      className={
        allocationId
          ? "flex flex-wrap items-end gap-3"
          : "flex max-w-xl flex-col gap-4"
      }
    >
      {(state) => (
        <>
          {paymentId ? (
            <input type="hidden" name="paymentId" value={paymentId} />
          ) : null}
          {allocationId ? (
            <input type="hidden" name="allocationId" value={allocationId} />
          ) : null}
          <FormField
            label={allocationId ? m.reverseAllocationLabel : m.reverseReason}
            hint={allocationId ? undefined : m.reverseReasonHint}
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

/** Queue a payment's WhatsApp receipt again (Phase 25B.2). */
export function ResendReceiptForm({
  action,
  paymentId,
}: {
  action: FormAction;
  paymentId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={messages.whatsapp.resendSubmit}
      pendingLabel={messages.whatsapp.resending}
      className="flex flex-col gap-2"
    >
      {() => <input type="hidden" name="paymentId" value={paymentId} />}
    </ActionForm>
  );
}
