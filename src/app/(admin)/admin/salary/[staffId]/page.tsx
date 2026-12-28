import { notFound } from "next/navigation";
import { SalaryForm } from "@/components/salary/salary-form";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { formatPaise, formatPeriod, paiseToInput } from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { getStaffSalary } from "@/modules/salary";
import { institutionToday, staffTypeLabel } from "@/modules/staff";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import { saveSalaryAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.salary;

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
  const [today, tenant] = await Promise.all([
    institutionToday(db, access.tenantId),
    requireTenant(),
  ]);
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
          {person.archived
            ? m.archivedNote
            : can(access, "salary.manage")
              ? m.ownNote
              : m.readOnly}
        </Alert>
      )}
    </div>
  );
}
