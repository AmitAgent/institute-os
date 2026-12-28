"use client";
import { useState } from "react";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import type { SalaryItemKind } from "@/lib/db/schema/salary";
import { messages } from "@/lib/messages";
import type { FormState } from "@/modules/organisation/form-state";

const m = messages.salary;

export type SalaryFormItem = {
  kind: SalaryItemKind;
  name: string;
  amount: string;
};
type Line = SalaryFormItem & { key: number };

/** The fixed allowances or deductions: any number of lines, each a name and an amount. */
function Lines({
  kind,
  lines,
  all,
  state,
  change,
  add,
  remove,
}: {
  kind: SalaryItemKind;
  lines: Line[];
  all: Line[];
  state: FormState;
  change: (key: number, part: Partial<SalaryFormItem>) => void;
  add: (kind: SalaryItemKind) => void;
  remove: (key: number) => void;
}) {
  const allowance = kind === "allowance";
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="font-semibold">
        {allowance ? m.allowances : m.deductions}
      </legend>
      <p className="text-sm text-ink-muted">
        {allowance ? m.allowancesHint : m.deductionsHint}
      </p>
      {lines.map((line) => {
        const at = `items.${all.indexOf(line)}`;
        return (
          <div
            key={line.key}
            className="grid grid-cols-[1fr_9rem] items-start gap-2 sm:grid-cols-[1fr_9rem_auto]"
          >
            <input type="hidden" name="itemKind" value={kind} />
            <FormField
              label={m.itemNameLabel}
              name="itemName"
              autoComplete="off"
              maxLength={60}
              value={line.name}
              onChange={(e) => change(line.key, { name: e.target.value })}
              error={fieldError(state, `${at}.name`)}
            />
            <FormField
              label={m.itemAmountLabel}
              name="itemAmount"
              inputMode="decimal"
              autoComplete="off"
              maxLength={20}
              value={line.amount}
              onChange={(e) => change(line.key, { amount: e.target.value })}
              error={fieldError(state, `${at}.amount`)}
            />
            <Button
              variant="secondary"
              className="justify-self-start sm:mt-6"
              onClick={() => remove(line.key)}
            >
              {m.remove} <span className="sr-only">{line.name}</span>
            </Button>
          </div>
        );
      })}
      <Button
        variant="secondary"
        className="self-start"
        onClick={() => add(kind)}
      >
        {allowance ? m.addAllowance : m.addDeduction}
      </Button>
    </fieldset>
  );
}

/** Set a salary, or change it from a month on. */
export function SalaryForm({
  action,
  staffId,
  month,
  monthly = "",
  payDay = "",
  items,
}: {
  action: FormAction;
  staffId: string;
  /** This month, `YYYY-MM`. */
  month: string;
  monthly?: string;
  payDay?: string;
  items: SalaryFormItem[];
}) {
  const [lines, setLines] = useState<Line[]>(() =>
    items.map((item, key) => ({ ...item, key })),
  );
  // Allowances first: the server reads the lines in the order they stand on the page.
  const ordered = [
    ...lines.filter((l) => l.kind === "allowance"),
    ...lines.filter((l) => l.kind === "deduction"),
  ];
  const parts = {
    all: ordered,
    change: (key: number, part: Partial<SalaryFormItem>) =>
      setLines((now) =>
        now.map((l) => (l.key === key ? { ...l, ...part } : l)),
      ),
    add: (kind: SalaryItemKind) =>
      setLines((now) => [
        ...now,
        {
          kind,
          name: "",
          amount: "",
          key: Math.max(-1, ...now.map((l) => l.key)) + 1,
        },
      ]),
    remove: (key: number) =>
      setLines((now) => now.filter((l) => l.key !== key)),
  };
  return (
    <ActionForm
      action={action}
      submitLabel={m.save}
      pendingLabel={m.saving}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <input type="hidden" name="staffId" value={staffId} />
          <FormField
            label={m.from}
            name="from"
            type="month"
            required
            defaultValue={fieldValue(state, "from", month)}
            error={fieldError(state, "from")}
          />
          <FormField
            label={m.monthly}
            name="monthly"
            inputMode="decimal"
            autoComplete="off"
            required
            maxLength={20}
            defaultValue={fieldValue(state, "monthly", monthly)}
            error={fieldError(state, "monthly")}
          />
          <FormField
            label={m.payDay}
            hint={m.payDayHint}
            name="payDay"
            type="number"
            inputMode="numeric"
            min={1}
            max={28}
            required
            defaultValue={fieldValue(state, "payDay", payDay)}
            error={fieldError(state, "payDay")}
          />
          {(["allowance", "deduction"] as const).map((kind) => (
            <Lines
              key={kind}
              kind={kind}
              lines={ordered.filter((l) => l.kind === kind)}
              state={state}
              {...parts}
            />
          ))}
          <p className="text-sm text-ink-muted">{m.noBank}</p>
        </>
      )}
    </ActionForm>
  );
}
