import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatDay, formatPeriod } from "@/modules/finance/format";
import { formatPaise } from "@/modules/finance/money";
import { requirePermission } from "@/modules/identity-access/context";
import {
  getMyChild,
  getMyChildFees,
  listMyChildren,
} from "@/modules/parent-portal";
import {
  RELATIONSHIP_LABELS,
  formatDate,
  formatDateOfBirth,
} from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";

export const dynamic = "force-dynamic";

const m = messages.parentPortal;

/**
 * One child (Phase 19A.2). The id in the address only picks from the children the server worked out for this
 * parent; anything else, including another family's child, is the same "not found".
 */
export default async function ChildPage({
  params,
}: {
  params: Promise<{ studentId: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { studentId } = await params;
  const db = getDb();
  const child = await getMyChild(db, access, studentId);
  if (!child) notFound();
  const [children, fees, tenant] = await Promise.all([
    listMyChildren(db, access),
    getMyChildFees(db, access, child.studentId),
    requireTenant(),
  ]);
  const others = children.filter((c) => c.studentId !== child.studentId);

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <nav aria-label={m.childrenNav} className="flex flex-wrap gap-x-4">
        <Link
          href="/parent"
          className="inline-flex min-h-11 items-center underline"
        >
          {m.backToChildren}
        </Link>
        {others.map((other) => (
          <Link
            key={other.studentId}
            href={`/parent/children/${other.studentId}`}
            className="inline-flex min-h-11 items-center underline"
          >
            {other.fullName}
          </Link>
        ))}
      </nav>
      <h1 className="text-2xl font-semibold">{child.fullName}</h1>

      <section
        aria-labelledby="details-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="details-heading" className="text-xl font-semibold">
          {m.detailsHeading}
        </h2>
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[12rem_1fr]">
          <dt className="font-medium">{m.admissionNumber}</dt>
          <dd>{child.admissionNumber ?? m.notGiven}</dd>
          <dt className="font-medium">{m.dateOfBirth}</dt>
          <dd>{formatDateOfBirth(child.dateOfBirth)}</dd>
          <dt className="font-medium">{m.relationship}</dt>
          <dd>{RELATIONSHIP_LABELS[child.relationshipType]}</dd>
        </dl>
      </section>

      <section
        aria-labelledby="programs-heading"
        className="flex flex-col gap-3 border-t border-slate-300 pt-4"
      >
        <h2 id="programs-heading" className="text-xl font-semibold">
          {m.enrollmentsHeading}
        </h2>
        {child.enrollments.length === 0 ? (
          <p>{m.noEnrollments}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {child.enrollments.map((e) => (
              <li
                key={e.enrollmentId}
                className="rounded-md border border-slate-300 px-4 py-3"
              >
                <p className="font-medium">
                  {e.branchName} · {e.programName}
                </p>
                <p className="text-sm text-slate-700">
                  {m.status[e.status]} ·{" "}
                  {m.since.replace(
                    "{date}",
                    formatDate(e.since, tenant.settings.timezone),
                  )}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        aria-labelledby="fees-heading"
        className="flex flex-col gap-3 border-t border-slate-300 pt-4"
      >
        <h2 id="fees-heading" className="text-xl font-semibold">
          {m.feesHeading}
        </h2>
        {!fees ? (
          <Alert variant="info">{m.feesNotShared}</Alert>
        ) : (
          <>
            <p className="text-sm text-slate-700">
              {m.feesAsOf.replace("{date}", formatDay(fees.asOf))}
            </p>
            {fees.enrollments.map((e) => (
              <div key={e.enrollmentId} className="flex flex-col gap-2">
                <h3 className="text-lg font-semibold">
                  {e.branchName} · {e.programName}
                </h3>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                  <dt>{m.outstanding}</dt>
                  <dd className="font-mono font-semibold">
                    {formatPaise(e.outstandingPaise)}
                  </dd>
                  {e.overduePaise > 0 ? (
                    <>
                      <dt className="text-red-800">{m.overdue}</dt>
                      <dd className="font-mono font-semibold text-red-800">
                        {formatPaise(e.overduePaise)}
                      </dd>
                    </>
                  ) : null}
                </dl>
                <Table
                  caption={`${m.feesHeading}: ${e.programName}`}
                  emptyTitle={m.noInvoices}
                  headers={[
                    m.colMonth,
                    m.colDue,
                    m.colTotal,
                    m.colPaid,
                    m.colOutstanding,
                  ]}
                  rows={e.invoices.map((i) => [
                    <span key="p" className="flex flex-col">
                      {formatPeriod(i.period)}
                      <span className="text-xs text-slate-600">
                        {i.invoiceNumber}
                      </span>
                    </span>,
                    formatDay(i.dueOn),
                    <span key="t" className="font-mono">
                      {formatPaise(i.totalPaise)}
                    </span>,
                    <span key="d" className="font-mono">
                      {formatPaise(i.paidPaise)}
                    </span>,
                    <span
                      key="o"
                      className="flex flex-wrap items-center gap-2 font-mono"
                    >
                      {formatPaise(i.outstandingPaise)}
                      {i.overdue ? (
                        <span className="rounded-full border border-red-700 bg-red-50 px-2 text-xs text-red-900">
                          {m.overdueBadge}
                        </span>
                      ) : i.outstandingPaise === 0 ? (
                        <span className="rounded-full border border-green-700 bg-green-50 px-2 text-xs text-green-900">
                          {m.paidBadge}
                        </span>
                      ) : null}
                    </span>,
                  ])}
                />
              </div>
            ))}
          </>
        )}
      </section>
    </div>
  );
}
