import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { StatGrid, StatTile } from "@/components/ui/stat-tile";
import { DataTable } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import {
  addPaise,
  formatPaise,
  formatPaiseShort,
  formatPeriod,
} from "@/modules/finance";
import { requirePermission } from "@/modules/identity-access/context";
import { hasAllBranches } from "@/modules/identity-access/policy";
import { listSalaries } from "@/modules/salary";
import { staffTypeLabel } from "@/modules/staff";

export const dynamic = "force-dynamic";

const m = messages.salary;

/** Everyone's salary (ADR-0109): who has one, who does not, and what a month costs. */
export default async function SalaryPage() {
  const access = await requirePermission("salary.read");
  const rows = await listSalaries(getDb(), access);
  const set = rows.filter((r) => r.current);
  const missing = rows.length - set.length;
  const total = addPaise(...set.map((r) => r.current!.netPaise));
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title={m.title}
        description={m.intro}
        actions={<ButtonLink href="/admin/salary/pay">{m.run.link}</ButtonLink>}
      />
      {!hasAllBranches(access) ? (
        <Alert variant="info">{m.limitedNote}</Alert>
      ) : null}
      <StatGrid>
        <StatTile label={m.withSalary} value={set.length} />
        <StatTile
          label={m.withoutSalary}
          value={missing}
          tone={missing > 0 ? "danger" : "neutral"}
        />
        <StatTile
          label={m.monthTotal}
          value={
            <span title={formatPaise(total)}>{formatPaiseShort(total)}</span>
          }
          note={m.monthTotalNote}
        />
      </StatGrid>
      {missing > 0 ? (
        <Alert variant="warning">
          {fill(m.notSetAlert, { count: missing })}
        </Alert>
      ) : null}
      <DataTable
        caption={m.title}
        titleColumns={1}
        headers={[
          m.colName,
          m.colType,
          m.colBranch,
          m.colSalary,
          m.colSince,
          "",
        ]}
        emptyTitle={m.none}
        rows={rows.map((r) => [
          <span key="n" className="font-medium">
            {r.name}
          </span>,
          staffTypeLabel(r.staffType, r.staffTypeOther),
          r.branchName,
          r.current ? (
            <span key="s" className="num whitespace-nowrap">
              {formatPaise(r.current.netPaise)}
            </span>
          ) : (
            <Badge key="s" tone="warning">
              {m.notSet}
            </Badge>
          ),
          <span key="f">
            {r.current ? formatPeriod(r.current.from) : "—"}
            {r.nextFrom ? (
              <span className="block text-sm text-ink-muted">
                {fill(m.changesFrom, { month: formatPeriod(r.nextFrom) })}
              </span>
            ) : null}
          </span>,
          <Link
            key="o"
            href={`/admin/salary/${r.staffId}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {m.open}
            <span className="sr-only"> {r.name}</span>
          </Link>,
        ])}
      />
    </div>
  );
}
