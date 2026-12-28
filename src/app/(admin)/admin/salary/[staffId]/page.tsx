import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { ReasonButtonForm } from "@/components/finance/money-forms";
import { AdvanceForm } from "@/components/salary/advance-form";
import { SalaryForm } from "@/components/salary/salary-form";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import {
  formatDay,
  formatPaise,
  formatPeriod,
  paiseToInput,
} from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { getStaffSalary, staffPayments } from "@/modules/salary";
import { institutionToday, staffTypeLabel } from "@/modules/staff";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import {
  cancelAdvanceAction,
  giveAdvanceAction,
  saveSalaryAction,
  voidSalaryAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.salary;
const box = "flex flex-col gap-1 rounded-control border border-line p-3";

/** Voiding is rare and needs a reason: it stays folded away. */
function VoidForm(props: {
  action: typeof voidSalaryAction;
  hidden: Record<string, string>;
  label: string;
}) {
  return (
    <details>
      <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
        {props.label}
      </summary>
      <ReasonButtonForm {...props} withReason variant="danger" />
    </details>
  );
}

/** One staff member's salary, its history, and the form to change it from a month on (ADR-0109). */
export default async function StaffSalaryPage({
  params,
}: {
  params: Promise<{ staffId: string }>;
}) {
  const access = await requirePermission("salary.read");
  const { staffId } = await params;
  const db = getDb();
  const person = await getStaffSalary(db, access, staffId);
  if (!person) notFound();
  const [today, tenant, payments] = await Promise.all([
    institutionToday(db, access.tenantId),
    requireTenant(),
    staffPayments(db, access, staffId),
  ]);
  const manage = can(access, "salary.manage");
  const owed = payments.advances.reduce((n, a) => n + a.balancePaise, 0);
  // The form starts from the newest salary: a raise usually changes one number.
  const latest = person.history[0];
  const month = today.slice(0, 7);
  return (
    <div className="flex max-w-3xl flex-col gap-stack">
      <PageHeader
        back={{ href: "/admin/salary", label: m.back }}
        title={person.name}
        description={`${staffTypeLabel(person.staffType, person.staffTypeOther)} · ${person.branchName}`}
      />

      {person.left && owed > 0 ? (
        <Alert variant="warning">
          {fill(m.advance.owedByLeaver, {
            name: person.name,
            amount: formatPaise(owed),
          })}
        </Alert>
      ) : null}

      <Card title={m.historyHeading}>
        {person.history.length === 0 ? (
          <Alert variant="warning">{m.noHistory}</Alert>
        ) : (
          <ul className="flex flex-col gap-3">
            {person.history.map((x) => (
              <li
                key={x.id}
                className="flex flex-col gap-2 rounded-control border border-line p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">{formatPeriod(x.from)}</h3>
                  <Badge
                    tone={
                      x.state === "current"
                        ? "success"
                        : x.state === "next"
                          ? "info"
                          : "neutral"
                    }
                  >
                    {m.states[x.state]}
                  </Badge>
                </div>
                <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
                  <dt>{m.basic}</dt>
                  <dd className="num text-right">
                    {formatPaise(x.monthlyPaise)}
                  </dd>
                  {x.items.map((item, i) => (
                    <div key={i} className="contents">
                      <dt className="text-wrap-name">{item.name}</dt>
                      <dd className="num text-right">
                        {formatPaise(
                          item.kind === "allowance"
                            ? item.amountPaise
                            : -item.amountPaise,
                        )}
                      </dd>
                    </div>
                  ))}
                  <dt className="font-semibold">{m.total}</dt>
                  <dd className="num text-right font-semibold">
                    {formatPaise(x.netPaise)}
                  </dd>
                </dl>
                <p className="text-sm text-ink-muted">
                  {fill(m.payDayLine, { day: x.payDay })}
                  {" · "}
                  {fill(m.by, {
                    name: x.createdByName,
                    date: formatDate(x.createdAt, tenant.settings.timezone),
                  })}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {person.canChange ? (
        <Card
          title={latest ? m.changeHeading : m.setHeading}
          {...(latest ? { description: m.changeIntro } : {})}
        >
          <SalaryForm
            // A saved change starts the form again from the new salary.
            key={latest?.id ?? "new"}
            action={saveSalaryAction}
            staffId={person.staffId}
            // A raise that is still to come is corrected in its own month.
            month={latest && latest.from > month ? latest.from : month}
            {...(latest
              ? {
                  monthly: paiseToInput(latest.monthlyPaise),
                  payDay: String(latest.payDay),
                }
              : {})}
            items={(latest?.items ?? []).map((item) => ({
              kind: item.kind,
              name: item.name,
              amount: paiseToInput(item.amountPaise),
            }))}
          />
        </Card>
      ) : (
        <Alert variant="info">
          {person.archived ? m.archivedNote : manage ? m.ownNote : m.readOnly}
        </Alert>
      )}

      <Card
        title={m.advance.heading}
        {...(owed > 0
          ? {
              description: fill(m.advance.owed, { amount: formatPaise(owed) }),
            }
          : {})}
      >
        {payments.advances.length === 0 ? (
          <p>{m.advance.none}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {payments.advances.map((a) => (
              <li key={a.id} className={box}>
                <p className="font-medium">
                  {fill(m.advance.line, {
                    amount: formatPaise(a.amountPaise),
                    date: formatDay(a.givenOn),
                    method: m.run.methods[a.method],
                  })}
                  {a.reference ? ` · ${a.reference}` : ""}
                </p>
                <p className="text-sm text-ink-muted">
                  {a.cancelled !== null
                    ? `${m.advance.cancelled}: ${a.cancelled}`
                    : a.balancePaise === 0
                      ? m.advance.done
                      : `${fill(m.advance.owed, { amount: formatPaise(a.balancePaise) })} · ${fill(
                          m.advance.plan,
                          {
                            amount: formatPaise(a.instalmentPaise),
                            month: formatPeriod(a.firstMonth),
                          },
                        )}`}
                </p>
                {person.canChange &&
                a.cancelled === null &&
                a.recoveredPaise === 0 ? (
                  <VoidForm
                    action={cancelAdvanceAction}
                    hidden={{ advanceId: a.id }}
                    label={m.advance.cancel}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {person.canChange ? (
          <>
            <h3 className="font-semibold">{m.advance.giveHeading}</h3>
            <p className="text-sm text-ink-muted">{m.advance.giveIntro}</p>
            <AdvanceForm
              // A new form, with a new key, once an advance is saved.
              key={payments.advances.length}
              action={giveAdvanceAction}
              staffId={person.staffId}
              idempotencyKey={randomUUID()}
              today={today}
            />
          </>
        ) : null}
      </Card>

      <Card title={m.run.historyHeading}>
        {payments.salaries.length === 0 ? (
          <p>{m.run.noHistory}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {payments.salaries.map((x) => (
              <li key={x.id} className={box}>
                <p className="flex flex-wrap justify-between gap-2 font-medium">
                  <span>{formatPeriod(x.month)}</span>
                  <span
                    className={
                      x.voidReason === null ? "num" : "num line-through"
                    }
                  >
                    {formatPaise(x.netPaise)}
                  </span>
                </p>
                <p className="text-sm text-ink-muted">
                  {formatDay(x.paidOn)}
                  {x.method ? ` · ${m.run.methods[x.method]}` : ""}
                  {x.reference ? ` · ${x.reference}` : ""}
                  {x.voidReason !== null
                    ? ` · ${m.run.voided}: ${x.voidReason}`
                    : ""}
                </p>
                {x.voidReason === null ? (
                  <a
                    href={`/admin/salary/slips/${x.id}`}
                    className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
                  >
                    {m.slip.download}
                    <span className="sr-only"> {formatPeriod(x.month)}</span>
                  </a>
                ) : null}
                {manage && x.voidReason === null ? (
                  <VoidForm
                    action={voidSalaryAction}
                    hidden={{ salaryId: x.id }}
                    label={m.run.void}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
