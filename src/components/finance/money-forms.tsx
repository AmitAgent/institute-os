"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.moneyOut;
type Option = { value: string; label: string };
const select =
  "min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base";

function Hidden({ values }: { values: Record<string, string> }) {
  return (
    <>
      {Object.entries(values).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </>
  );
}

function Select({
  label,
  name,
  options,
  defaultValue,
  error,
}: {
  label: string;
  name: string;
  options: Option[];
  defaultValue: string;
  error?: string;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}
      <select
        name={name}
        defaultValue={defaultValue}
        className={select}
        aria-invalid={error ? true : undefined}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {error ? <span className="text-danger">{error}</span> : null}
    </label>
  );
}

/** `online` (back through the payment gateway) only for a refund of an online payment (Phase 49). */
const methodOptions = (online = false): Option[] =>
  (Object.keys(m.methods) as (keyof typeof m.methods)[])
    .filter((k) => k !== "online" || online)
    .map((k) => ({
      value: k,
      label: m.methods[k],
    }));

/** Ask for a refund from one payment. */
export function RefundForm({
  action,
  paymentId,
  today,
  online = false,
}: {
  action: FormAction;
  paymentId: string;
  today: string;
  /** The payment was made online: offer (and default to) a refund through the gateway. */
  online?: boolean;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.requestRefund}
      pendingLabel={m.requesting}
      variant="secondary"
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <Hidden values={{ paymentId }} />
          <FormField
            label={m.refundAmount}
            name="amount"
            inputMode="decimal"
            required
            maxLength={20}
            defaultValue={fieldValue(state, "amount", "")}
            error={fieldError(state, "amount")}
          />
          <Select
            label={m.refundMethod}
            name="method"
            options={methodOptions(online)}
            defaultValue={fieldValue(
              state,
              "method",
              online ? "online" : "cash",
            )}
            error={fieldError(state, "method")}
          />
          <FormField
            label={m.refundReference}
            name="reference"
            maxLength={100}
            defaultValue={fieldValue(state, "reference", "")}
            error={fieldError(state, "reference")}
          />
          <FormField
            label={m.refundPaidOn}
            name="paidOn"
            type="date"
            max={today}
            defaultValue={fieldValue(state, "paidOn", today)}
            error={fieldError(state, "paidOn")}
          />
          <FormField
            label={m.reason}
            name="reason"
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

/** Approve or reject one refund, with an optional note. */
export function DecideRefundForm({
  action,
  refundId,
}: {
  action: FormAction;
  refundId: string;
}) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      {(["approve", "reject"] as const).map((decision) => (
        <ActionForm
          key={decision}
          action={action}
          submitLabel={decision === "approve" ? m.approve : m.reject}
          pendingLabel={m.requesting}
          variant={decision === "approve" ? "primary" : "danger"}
          className="flex flex-wrap items-end gap-2"
        >
          <Hidden values={{ refundId, decision }} />
          {decision === "reject" ? (
            <FormField label={m.decisionNote} name="note" maxLength={500} />
          ) : null}
        </ActionForm>
      ))}
    </div>
  );
}

/** A button with hidden fields, optionally with a required reason. */
export function ReasonButtonForm({
  action,
  hidden,
  label,
  withReason,
  variant = "secondary",
}: {
  action: FormAction;
  hidden: Record<string, string>;
  label: string;
  withReason?: boolean;
  variant?: "primary" | "secondary" | "danger";
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={label}
      pendingLabel={m.requesting}
      variant={variant}
      className="flex flex-wrap items-end gap-2"
    >
      {(state) => (
        <>
          <Hidden values={hidden} />
          {withReason ? (
            <FormField
              label={m.reason}
              name="reason"
              required
              minLength={3}
              maxLength={500}
              defaultValue={fieldValue(state, "reason", "")}
              error={fieldError(state, "reason")}
            />
          ) : null}
        </>
      )}
    </ActionForm>
  );
}

/** Write off or correct part of an invoice. */
export function AdjustmentForm({
  action,
  invoiceId,
}: {
  action: FormAction;
  invoiceId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.recordAdjustment}
      pendingLabel={m.requesting}
      variant="secondary"
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <Hidden values={{ invoiceId }} />
          <Select
            label={m.adjustmentKind}
            name="kind"
            options={[
              { value: "write_off", label: m.kinds.write_off },
              { value: "correction", label: m.kinds.correction },
            ]}
            defaultValue={fieldValue(state, "kind", "write_off")}
            error={fieldError(state, "kind")}
          />
          <FormField
            label={m.adjustmentAmount}
            name="amount"
            inputMode="decimal"
            required
            maxLength={20}
            defaultValue={fieldValue(state, "amount", "")}
            error={fieldError(state, "amount")}
          />
          <FormField
            label={m.reason}
            name="reason"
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

/** Record an expense, with an optional bill. The key was made by the server when it rendered the page. */
export function ExpenseForm({
  action,
  idempotencyKey,
  branches,
  categories,
  today,
}: {
  action: FormAction;
  idempotencyKey: string;
  branches: Option[];
  categories: Option[];
  today: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.save}
      pendingLabel={m.requesting}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <Hidden values={{ idempotencyKey }} />
          <Select
            label={m.branch}
            name="branchId"
            options={branches}
            defaultValue={fieldValue(
              state,
              "branchId",
              branches[0]?.value ?? "",
            )}
            error={fieldError(state, "branchId")}
          />
          <Select
            label={m.category}
            name="categoryId"
            options={categories}
            defaultValue={fieldValue(
              state,
              "categoryId",
              categories[0]?.value ?? "",
            )}
            error={fieldError(state, "categoryId")}
          />
          <FormField
            label={m.amount}
            name="amount"
            inputMode="decimal"
            required
            maxLength={20}
            defaultValue={fieldValue(state, "amount", "")}
            error={fieldError(state, "amount")}
          />
          <Select
            label={m.method}
            name="method"
            options={methodOptions()}
            defaultValue={fieldValue(state, "method", "cash")}
            error={fieldError(state, "method")}
          />
          <FormField
            label={m.reference}
            name="reference"
            maxLength={100}
            defaultValue={fieldValue(state, "reference", "")}
            error={fieldError(state, "reference")}
          />
          <FormField
            label={m.paidOn}
            name="paidOn"
            type="date"
            max={today}
            defaultValue={fieldValue(state, "paidOn", today)}
            error={fieldError(state, "paidOn")}
          />
          <FormField
            label={m.paidBy}
            hint={m.paidByHint}
            name="paidBy"
            required
            maxLength={100}
            defaultValue={fieldValue(state, "paidBy", "")}
            error={fieldError(state, "paidBy")}
          />
          <FormField
            label={m.payee}
            name="payee"
            maxLength={100}
            defaultValue={fieldValue(state, "payee", "")}
            error={fieldError(state, "payee")}
          />
          <FormField
            label={m.note}
            name="note"
            maxLength={500}
            defaultValue={fieldValue(state, "note", "")}
            error={fieldError(state, "note")}
          />
          <label className="flex flex-col gap-1 text-sm font-medium">
            {m.bill}
            <input
              type="file"
              name="bill"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              className="min-h-11"
            />
          </label>
        </>
      )}
    </ActionForm>
  );
}

/** Add an expense category. */
export function CategoryForm({ action }: { action: FormAction }) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.addCategory}
      pendingLabel={m.requesting}
      variant="secondary"
      className="flex flex-wrap items-end gap-2"
    >
      {(state) => (
        <FormField
          label={m.newCategory}
          name="name"
          required
          maxLength={60}
          defaultValue={fieldValue(state, "name", "")}
          error={fieldError(state, "name")}
        />
      )}
    </ActionForm>
  );
}
