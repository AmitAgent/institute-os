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
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { DataTable } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import type {
  GenerateBillsResult,
  MonthPreview,
  RepairResult,
} from "@/modules/finance/bills";
import { formatPeriod } from "@/modules/finance/format";
import { formatPaise } from "@/modules/finance/money";

const m = messages.monthlyBills;

const number = (value: number) => value.toLocaleString("en-IN");
/** Counts in words with an Indian-style number: "1,250 students". */
const counted = (text: string, count: number, more = {}) =>
  fill(text, { ...more, count: count === 1 ? 1 : number(count) });

function LeftOut({
  caption,
  list,
}: {
  caption: string;
  list: MonthPreview["conflicts"];
}) {
  const clash = list.students.some((x) => x.feeHeadName);
  return (
    <>
      <DataTable
        caption={caption}
        titleColumns={2}
        headers={[
          m.colStudent,
          m.colGroup,
          m.colBranch,
          m.colAdmission,
          ...(clash ? [m.colHead] : []),
        ]}
        rows={list.students.map((x) => [
          <Link
            key="s"
            href={`/admin/fees/accounts/${x.accountId}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {x.studentName}
          </Link>,
          x.group || m.noGroup,
          x.branchName,
          x.admissionNumber ?? "–",
          ...(clash ? [x.feeHeadName] : []),
        ])}
      />
      {list.count > list.students.length ? (
        <p>{counted(m.more, list.count - list.students.length)}</p>
      ) : null}
    </>
  );
}

/** Look at a month, see who is left out, then make its bills (Phase 110). */
export function MonthlyBills({
  first,
  canMake,
  canAddFee,
  preview,
  generate,
  repair,
}: {
  first: MonthPreview;
  canMake: boolean;
  canAddFee: boolean;
  preview: (period: string) => Promise<MonthPreview | null>;
  generate: (
    period: string,
    seen: { count: number; totalPaise: number },
  ) => Promise<GenerateBillsResult | null>;
  repair: (seen: number) => Promise<RepairResult | null>;
}) {
  const [month, setMonth] = useState(first.period);
  const [seen, setSeen] = useState(first);
  const [asking, setAsking] = useState<"make" | "repair" | null>(null);
  const [note, setNote] = useState<{
    kind: "success" | "error" | "warning";
    text: string;
  } | null>(null);
  const [pending, start] = useTransition();
  const answer = useRef<HTMLDivElement>(null);
  const name = formatPeriod(seen.period);
  const total = formatPaise(seen.totalPaise);

  const look = async (period: string) => {
    const next = await preview(period).catch(() => null);
    if (next) setSeen(next);
    else setNote({ kind: "error", text: m.loadFailed });
  };
  const make = () =>
    start(async () => {
      const result = await generate(seen.period, {
        count: seen.count,
        totalPaise: seen.totalPaise,
      }).catch(() => null);
      setAsking(null);
      setNote(
        !result
          ? { kind: "error", text: m.failed }
          : result.status === "changed"
            ? { kind: "warning", text: m.changed }
            : {
                kind: "success",
                text: counted(m.done, result.count, {
                  month: name,
                  total: formatPaise(result.totalPaise),
                }),
              },
      );
      await look(seen.period);
      requestAnimationFrame(() => answer.current?.focus());
    });
  const open = () =>
    start(async () => {
      const result = await repair(seen.noAccount.count).catch(() => null);
      setAsking(null);
      setNote(
        !result
          ? { kind: "error", text: m.repairFailed }
          : result.status === "changed"
            ? { kind: "warning", text: m.repairChanged }
            : { kind: "success", text: counted(m.repaired, result.count) },
      );
      await look(seen.period);
      requestAnimationFrame(() => answer.current?.focus());
    });

  const others = [
    ...(seen.already ? [counted(m.already, seen.already)] : []),
    ...(seen.nothingDue ? [counted(m.nothingDue, seen.nothingDue)] : []),
    ...(seen.cancelled ? [counted(m.cancelled, seen.cancelled)] : []),
  ];
  return (
    <>
      <Card title={m.makeHeading}>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            setNote(null);
            start(() => look(month));
          }}
        >
          <FormField
            label={m.month}
            type="month"
            required
            value={month}
            onChange={(event) => setMonth(event.target.value)}
          />
          <Button type="submit" variant="secondary" disabled={pending}>
            {pending ? m.checking : m.check}
          </Button>
        </form>
        <div
          ref={answer}
          tabIndex={-1}
          aria-live="polite"
          aria-busy={pending}
          className="flex flex-col gap-3 outline-none"
        >
          {note ? <Alert variant={note.kind}>{note.text}</Alert> : null}
          <h3 className="text-lg font-semibold">
            {seen.count > 0
              ? counted(m.toMake, seen.count, { month: name, total })
              : fill(m.nothingToMake, { month: name })}
          </h3>
          {others.length > 0 ? (
            <ul className="list-disc pl-5 text-ink-muted">
              {others.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
          {seen.dueBeforeToday > 0 ? (
            <Alert variant="warning">
              {counted(m.dueBefore, seen.dueBeforeToday)}
            </Alert>
          ) : null}
          {seen.count > 0 ? (
            <DataTable
              caption={m.makeHeading}
              titleColumns={2}
              headers={[m.colGroup, m.colBranch, m.colStudents, m.colTotal]}
              rows={seen.groups.map((g) => [
                <span key="g" className="font-medium">
                  {g.label || m.noGroup}
                </span>,
                g.branchName,
                number(g.count),
                <span key="t" className="num whitespace-nowrap">
                  {formatPaise(g.totalPaise)}
                </span>,
              ])}
            />
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {seen.count > 0 && canMake ? (
            <Button
              disabled={pending}
              onClick={() => {
                setNote(null);
                setAsking("make");
              }}
            >
              {counted(m.make, seen.count)}
            </Button>
          ) : null}
          {seen.already > 0 ? (
            <ButtonLink
              variant="secondary"
              href={`/admin/fees/invoices?month=${seen.period}`}
            >
              {fill(m.seeBills, { month: name })}
            </ButtonLink>
          ) : null}
          {!canMake ? (
            <p className="text-sm text-ink-muted">{m.onlyManage}</p>
          ) : null}
        </div>
      </Card>

      {seen.noAccount.count > 0 ? (
        <Card title={counted(m.noAccountTitle, seen.noAccount.count)}>
          <Alert variant="warning">{m.noAccountText}</Alert>
          {canMake ? (
            <Button
              variant="secondary"
              className="self-start"
              disabled={pending}
              onClick={() => {
                setNote(null);
                setAsking("repair");
              }}
            >
              {counted(m.repair, seen.noAccount.count)}
            </Button>
          ) : null}
          <details>
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
              {m.showStudents}
            </summary>
            <DataTable
              caption={counted(m.noAccountTitle, seen.noAccount.count)}
              titleColumns={2}
              headers={[m.colStudent, m.colBranch, m.colAdmission]}
              rows={seen.noAccount.students.map((x) => [
                <Link
                  key="s"
                  href={`/admin/students/${x.studentId}`}
                  className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                >
                  {x.studentName}
                </Link>,
                x.branchName,
                x.admissionNumber ?? "–",
              ])}
            />
            {seen.noAccount.count > seen.noAccount.students.length ? (
              <p>
                {counted(
                  m.more,
                  seen.noAccount.count - seen.noAccount.students.length,
                )}
              </p>
            ) : null}
          </details>
        </Card>
      ) : null}

      <Card
        title={counted(m.noFeeTitle, seen.noFee.count)}
        description={
          seen.noFee.count > 0
            ? fill(m.noFeeText, { month: name })
            : seen.noAccount.count > 0
              ? m.noFeeNoneOfAccounts
              : m.noFeeNone
        }
      >
        {seen.noFee.count > 0 ? (
          <>
            <ul className="flex flex-wrap gap-2 text-sm">
              {seen.noFee.groups.map((g) => (
                <li
                  key={`${g.branchName} ${g.label}`}
                  className="rounded-control bg-sunken px-2.5 py-1"
                >
                  {fill(m.noFeeGroup, {
                    label: `${g.label || m.noGroup} · ${g.branchName}`,
                    count: number(g.count),
                  })}
                </li>
              ))}
            </ul>
            {canAddFee ? (
              <ButtonLink
                variant="secondary"
                href="/admin/fees/structures/new"
                className="self-start"
              >
                {m.addFee}
              </ButtonLink>
            ) : null}
            <details>
              <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
                {m.showStudents}
              </summary>
              <LeftOut
                caption={counted(m.noFeeTitle, seen.noFee.count)}
                list={seen.noFee}
              />
            </details>
          </>
        ) : null}
      </Card>

      {seen.conflicts.count > 0 ? (
        <Card
          title={counted(m.conflictTitle, seen.conflicts.count)}
          description={m.conflictText}
        >
          <LeftOut
            caption={counted(m.conflictTitle, seen.conflicts.count)}
            list={seen.conflicts}
          />
        </Card>
      ) : null}

      <Dialog
        open={asking === "make"}
        onClose={() => setAsking(null)}
        title={counted(m.confirmTitle, seen.count, { month: name })}
      >
        <div className="flex flex-col gap-4 text-base">
          <p>{fill(m.confirmText, { total })}</p>
          {seen.noAccount.count > 0 ? (
            <Alert variant="warning">
              {counted(m.confirmNoAccount, seen.noAccount.count)}
            </Alert>
          ) : null}
          <Button className="self-start" disabled={pending} onClick={make}>
            {pending ? m.making : m.confirm}
          </Button>
        </div>
      </Dialog>
      <Dialog
        open={asking === "repair"}
        onClose={() => setAsking(null)}
        title={counted(m.repairTitle, seen.noAccount.count)}
      >
        <div className="flex flex-col gap-4 text-base">
          <p>{m.repairText}</p>
          <Button className="self-start" disabled={pending} onClick={open}>
            {pending ? m.repairing : m.repairConfirm}
          </Button>
        </div>
      </Dialog>
    </>
  );
}

/** The owner's switch for automatic bills, and the day. */
export function AutomationForm({
  action,
  automatic,
  billingDay,
}: {
  action: FormAction;
  automatic: boolean;
  billingDay: number;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.save}
      pendingLabel={m.saving}
      className="flex max-w-sm flex-col gap-3"
    >
      {(state) => (
        <>
          <label className="flex min-h-11 items-center gap-3 font-medium">
            <input
              type="checkbox"
              name="automatic"
              defaultChecked={automatic}
              className="size-5 shrink-0"
            />
            {m.autoSwitch}
          </label>
          <FormField
            label={m.day}
            hint={m.dayHint}
            name="billingDay"
            type="number"
            inputMode="numeric"
            min={1}
            max={28}
            required
            defaultValue={fieldValue(state, "billingDay", String(billingDay))}
            error={fieldError(state, "billingDay")}
          />
        </>
      )}
    </ActionForm>
  );
}
