"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.concessions;
type Option = { value: string; label: string };
const selectClass =
  "min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base";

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
        className={selectClass}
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

/** Propose a concession for one fee account. */
export function ConcessionForm({
  action,
  feeAccountId,
  types,
  heads,
  month,
}: {
  action: FormAction;
  feeAccountId: string;
  types: Option[];
  heads: Option[];
  month: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.propose}
      pendingLabel={m.proposing}
      variant="secondary"
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="feeAccountId" value={feeAccountId} />
          <Select
            label={m.type}
            name="typeId"
            options={types}
            defaultValue={fieldValue(state, "typeId", types[0]?.value ?? "")}
            error={fieldError(state, "typeId")}
          />
          <Select
            label={m.feeHead}
            name="feeHeadId"
            options={heads}
            defaultValue={fieldValue(state, "feeHeadId", heads[0]?.value ?? "")}
            error={fieldError(state, "feeHeadId")}
          />
          <Select
            label={m.basis}
            name="basis"
            options={[
              { value: "percent", label: m.bases.percent },
              { value: "fixed", label: m.bases.fixed },
            ]}
            defaultValue={fieldValue(state, "basis", "percent")}
            error={fieldError(state, "basis")}
          />
          <FormField
            label={m.percent}
            hint={m.percentHint}
            name="percent"
            inputMode="decimal"
            maxLength={6}
            defaultValue={fieldValue(state, "percent", "")}
            error={fieldError(state, "percent")}
          />
          <FormField
            label={m.amount}
            hint={m.amountHint}
            name="amount"
            inputMode="decimal"
            maxLength={20}
            defaultValue={fieldValue(state, "amount", "")}
            error={fieldError(state, "amount")}
          />
          <FormField
            label={m.fromMonth}
            name="fromMonth"
            type="month"
            required
            defaultValue={fieldValue(state, "fromMonth", month)}
            error={fieldError(state, "fromMonth")}
          />
          <FormField
            label={m.toMonth}
            hint={m.toMonthHint}
            name="toMonth"
            type="month"
            defaultValue={fieldValue(state, "toMonth", "")}
            error={fieldError(state, "toMonth")}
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

/** Add a concession type. */
export function ConcessionTypeForm({ action }: { action: FormAction }) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.addType}
      pendingLabel={m.proposing}
      variant="secondary"
      className="flex flex-wrap items-end gap-3"
    >
      {(state) => (
        <>
          <FormField
            label={m.typeName}
            name="name"
            required
            maxLength={60}
            defaultValue={fieldValue(state, "name", "")}
            error={fieldError(state, "name")}
          />
          <Select
            label={m.category}
            name="category"
            options={(
              Object.keys(m.categories) as (keyof typeof m.categories)[]
            ).map((k) => ({ value: k, label: m.categories[k] }))}
            defaultValue={fieldValue(state, "category", "sibling")}
            error={fieldError(state, "category")}
          />
        </>
      )}
    </ActionForm>
  );
}
