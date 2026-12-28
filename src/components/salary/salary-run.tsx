"use client";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { DataTable } from "@/components/ui/table";
import {
  SALARY_DAY_RULES,
  SALARY_METHODS,
  type SalaryDayRule,
} from "@/lib/db/schema/salary";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { formatDay, formatPeriod } from "@/modules/finance/format";
import { formatPaise } from "@/modules/finance/money";
import {
  IDLE_FORM_STATE,
  type FormState,
} from "@/modules/organisation/form-state";
import type { SalaryToPay } from "@/modules/salary/run";

const m = messages.salary.run;
const link =
  "inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4";

/** How it was paid, the reference and the day: the same for a salary and an advance. */
export function PaymentFields({
  state,
  today,
  dayLabel,
}: {
  state: FormState;
  today: string;
  dayLabel: string;
}) {
  const method = fieldValue(state, "method", "cash");
  const problem = fieldError(state, "method");
  return (
    <>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {m.method}
        <select
          // React resets a form after its action: a new key keeps the choice after a refused save.
          key={method}
          name="method"
          defaultValue={method}
          aria-invalid={problem ? true : undefined}
          className="min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base"
        >
          {SALARY_METHODS.map((k) => (
            <option key={k} value={k}>
              {m.methods[k]}
            </option>
          ))}
        </select>
        {problem ? <span className="text-danger">{problem}</span> : null}
      </label>
      <FormField
        label={m.reference}
        hint={m.referenceHint}
        name="reference"
        autoComplete="off"
        maxLength={100}
        defaultValue={fieldValue(state, "reference", "")}
        error={fieldError(state, "reference")}
      />
      <FormField
        label={dayLabel}
        name="paidOn"
        type="date"
        required
        max={today}
        defaultValue={fieldValue(state, "paidOn", today)}
        error={fieldError(state, "paidOn")}
      />
    </>
  );
}

function Breakdown({ row }: { row: SalaryToPay }) {
  const { amounts: a, days } = row;
  const off = days.monthDays - days.employedDays;
  const lines: [string, number][] = [
    [m.monthly, a.monthlyPaise],
    [m.allowances, a.allowancesPaise],
    [fill(m.notEmployed, { days: off }), -a.notEmployedPaise],
    [fill(m.leave, { days: days.lostHalves / 2 }), -a.leavePaise],
    [m.deductions, -a.deductionsPaise],
    [m.advance, -a.advancePaise],
  ];
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-base">
      {lines
        .filter(([, paise]) => paise !== 0)
        .map(([label, paise]) => (
          <div key={label} className="contents">
            <dt>{label}</dt>
            <dd className="num text-right">{formatPaise(paise)}</dd>
          </div>
        ))}
      <dt className="font-semibold">{m.net}</dt>
      <dd className="num text-right font-semibold">
        {formatPaise(a.netPaise)}
      </dd>
    </dl>
  );
}

/** What the reader should know before paying: days that were not marked, leave that was never approved. */
function Notes({ row }: { row: SalaryToPay }) {
  const { days } = row;
  const notes = [
    ...(days.paidLeaveHalves > 0
      ? [fill(m.paidLeave, { days: days.paidLeaveHalves / 2 })]
      : []),
    ...(days.unmarkedDays > 0
      ? [fill(m.unmarked, { count: days.unmarkedDays })]
      : []),
    ...(days.leaveWithoutRequest > 0
      ? [fill(m.noRequest, { count: days.leaveWithoutRequest })]
      : []),
    ...(row.advanceLeftPaise > 0
      ? [fill(m.advanceLeft, { amount: formatPaise(row.advanceLeftPaise) })]
      : []),
  ];
  return notes.length > 0 ? (
    <ul className="list-disc pl-5 text-ink-muted">
      {notes.map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  ) : null;
}

/** The salaries still to pay for a month: look at one, then record how it was paid. */
export function SalaryRun({
  month,
  today,
  rows,
  canPay,
  action,
}: {
  month: string;
  today: string;
  rows: SalaryToPay[];
  canPay: boolean;
  action: FormAction;
}) {
  const [asking, setAsking] = useState<string | null>(null);
  const [state, setState] = useState<FormState>(IDLE_FORM_STATE);
  const [pending, start] = useTransition();
  const answer = useRef<HTMLDivElement>(null);
  const row = rows.find((r) => r.staffId === asking);
  const name = formatPeriod(month);
  const submit = (form: FormData) =>
    start(async () => {
      const result = await action(IDLE_FORM_STATE, form);
      setState(result);
      if (result.status !== "success") return;
      setAsking(null);
      requestAnimationFrame(() => answer.current?.focus());
    });
  const note =
    state.status === "idle" ? null : (
      <Alert variant={state.status}>{state.message}</Alert>
    );
  return (
    <>
      <div
        ref={answer}
        tabIndex={-1}
        aria-live="polite"
        className="outline-none"
      >
        {row ? null : note}
      </div>
      {rows.length > 0 ? (
        <DataTable
          caption={fill(m.toPayHeading, { month: name })}
          titleColumns={1}
          headers={[
            messages.salary.colName,
            m.colDays,
            m.colAdvance,
            m.colPay,
            m.colDue,
            "",
          ]}
          rows={rows.map((r) => [
            <Link key="n" href={`/admin/salary/${r.staffId}`} className={link}>
              {r.name}
            </Link>,
            r.days.lostHalves > 0 ? r.days.lostHalves / 2 : "–",
            <span key="a" className="num whitespace-nowrap">
              {r.amounts.advancePaise > 0
                ? formatPaise(r.amounts.advancePaise)
                : "–"}
            </span>,
            <span key="p" className="num whitespace-nowrap font-semibold">
              {formatPaise(r.amounts.netPaise)}
            </span>,
            formatDay(r.dueOn),
            <Button
              key="o"
              variant="secondary"
              onClick={() => {
                setState(IDLE_FORM_STATE);
                setAsking(r.staffId);
              }}
            >
              {canPay ? m.pay : m.look}{" "}
              <span className="sr-only">{r.name}</span>
            </Button>,
          ])}
        />
      ) : null}
      <Dialog
        open={Boolean(row)}
        onClose={() => setAsking(null)}
        title={
          row ? fill(canPay ? m.payTitle : m.lookTitle, { name: row.name }) : ""
        }
      >
        {row ? (
          <div className="flex flex-col gap-4 text-base">
            {note}
            <p>{fill(m.payText, { month: name })}</p>
            <Breakdown row={row} />
            <Notes row={row} />
            {canPay ? (
              <form action={submit} className="flex flex-col gap-4">
                <input type="hidden" name="staffId" value={row.staffId} />
                <input type="hidden" name="staffName" value={row.name} />
                <input type="hidden" name="month" value={month} />
                <input
                  type="hidden"
                  name="seenPaise"
                  value={row.amounts.netPaise}
                />
                {row.amounts.netPaise > 0 ? (
                  <PaymentFields
                    state={state}
                    today={today}
                    dayLabel={m.paidOn}
                  />
                ) : (
                  <>
                    <input type="hidden" name="paidOn" value={today} />
                    <p>{m.zeroNote}</p>
                  </>
                )}
                <Button type="submit" disabled={pending}>
                  {pending
                    ? m.paying
                    : row.amounts.netPaise > 0
                      ? fill(m.confirm, {
                          amount: formatPaise(row.amounts.netPaise),
                        })
                      : m.confirmZero}
                </Button>
              </form>
            ) : null}
          </div>
        ) : null}
      </Dialog>
    </>
  );
}

/** What one unpaid day costs: chosen by the owner, shown to everyone who sees salaries. */
export function DayRuleCard({
  rule,
  action,
}: {
  rule: SalaryDayRule;
  action: FormAction | null;
}) {
  return (
    <Card title={m.ruleHeading} description={m.ruleText}>
      {action ? (
        <ActionForm
          action={action}
          submitLabel={m.ruleSave}
          pendingLabel={m.paying}
          variant="secondary"
          className="flex flex-col items-start gap-3"
        >
          <fieldset key={rule} className="flex flex-col">
            <legend className="sr-only">{m.ruleHeading}</legend>
            {SALARY_DAY_RULES.map((k) => (
              <label key={k} className="flex min-h-11 items-center gap-3">
                <input
                  type="radio"
                  name="dayRule"
                  value={k}
                  defaultChecked={k === rule}
                  className="size-5 shrink-0"
                />
                {m.rules[k]}
              </label>
            ))}
          </fieldset>
        </ActionForm>
      ) : (
        <p>{fill(m.ruleNow, { rule: m.rules[rule] })}</p>
      )}
    </Card>
  );
}
