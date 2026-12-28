import Link from "next/link";
import { DayRuleCard, SalaryRun } from "@/components/salary/salary-run";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { PageHeader } from "@/components/ui/page-header";
import { StatGrid, StatTile } from "@/components/ui/stat-tile";
import { DataTable } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import {
  addPaise,
  formatDay,
  formatPaise,
  formatPaiseShort,
  formatPeriod,
} from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import {
  canSetDayRule,
  lastDayOf,
  monthNumber,
  monthOf,
  salaryMonth,
} from "@/modules/salary";
import { institutionToday } from "@/modules/staff";
import { paySalaryAction, saveDayRuleAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.salary.run;

/** The salaries of a month (ADR-0109): what each is, who is left out and why, and paying them one by one. */
export default async function PaySalariesPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const access = await requirePermission("salary.read");
  const db = getDb();
  const today = await institutionToday(db, access.tenantId);
  const now = today.slice(0, 7);
  // The month people pay for: this one from its last day, before that the one that ended.
  const usual = today >= lastDayOf(now) ? now : monthOf(monthNumber(now) - 1);
  const asked = (await searchParams).month ?? "";
  const valid =
    /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) && asked >= "2000-01" && asked <= now;
  const data = await salaryMonth(db, access, valid ? asked : usual);
  const month = formatPeriod(data.month);
  const manage = can(access, "salary.manage");
  const total = (list: number[]) => {
    const paise = addPaise(...list);
    return <span title={formatPaise(paise)}>{formatPaiseShort(paise)}</span>;
  };
  const people = (count: number) => fill(m.toPayCount, { count });
  const leftOut = [
    {
      list: data.notSet,
      title: m.notSetTitle,
      text: m.notSetText,
      at: "salary",
    },
    {
      list: data.noLeavingDate,
      title: m.noDateTitle,
      text: m.noDateText,
      at: "staff",
    },
  ].filter((x) => x.list.length > 0);
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        back={{ href: "/admin/salary", label: messages.salary.back }}
        title={m.title}
        description={m.intro}
      />
      {!hasAllBranches(access) ? (
        <Alert variant="info">{messages.salary.limitedNote}</Alert>
      ) : null}
      <form method="get" className="flex flex-wrap items-end gap-3">
        <FormField
          key={data.month}
          label={m.month}
          name="month"
          type="month"
          max={now}
          required
          defaultValue={data.month}
        />
        <Button type="submit" variant="secondary">
          {m.show}
        </Button>
      </form>
      <StatGrid>
        <StatTile
          label={m.toPay}
          value={total(data.toPay.map((r) => r.amounts.netPaise))}
          note={people(data.toPay.length)}
        />
        <StatTile
          label={m.paid}
          value={total(data.paid.map((r) => r.netPaise))}
          note={people(data.paid.length)}
        />
      </StatGrid>
      {!data.canPay ? (
        <Alert variant="info">{fill(m.tooEarly, { month })}</Alert>
      ) : null}
      {leftOut.map((x) => (
        <Alert key={x.at} variant="warning">
          <p className="font-semibold">
            {fill(x.title, { count: x.list.length })}
          </p>
          <p>{x.text}</p>
          <ul className="flex flex-wrap gap-x-4">
            {x.list.map((p) => (
              <li key={p.staffId}>
                <Link
                  href={`/admin/${x.at}/${p.staffId}`}
                  className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
                >
                  {p.name}
                </Link>
              </li>
            ))}
          </ul>
        </Alert>
      ))}
      <Card title={fill(m.toPayHeading, { month })}>
        {data.toPay.length === 0 ? (
          <p>{fill(data.paid.length > 0 ? m.allPaid : m.nothing, { month })}</p>
        ) : null}
        {!manage ? <p className="text-ink-muted">{m.onlyManage}</p> : null}
        <SalaryRun
          // Another month starts afresh, without the last answer.
          key={data.month}
          month={data.month}
          today={today}
          rows={data.toPay}
          canPay={manage && data.canPay}
          action={paySalaryAction}
        />
      </Card>
      {data.paid.length > 0 ? (
        <Card title={fill(m.paidHeading, { month })}>
          <DataTable
            caption={fill(m.paidHeading, { month })}
            titleColumns={1}
            headers={[
              messages.salary.colName,
              m.paid,
              m.colPaidOn,
              m.colMethod,
            ]}
            rows={data.paid.map((r) => [
              <Link
                key="n"
                href={`/admin/salary/${r.staffId}`}
                className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
              >
                {r.name}
              </Link>,
              <span key="p" className="num whitespace-nowrap">
                {formatPaise(r.netPaise)}
              </span>,
              formatDay(r.paidOn),
              r.method ? m.methods[r.method] : "–",
            ])}
          />
        </Card>
      ) : null}
      <DayRuleCard
        rule={data.rule}
        action={canSetDayRule(access) ? saveDayRuleAction : null}
      />
    </div>
  );
}
