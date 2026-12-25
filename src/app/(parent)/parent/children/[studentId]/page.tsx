import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatDay, formatPeriod } from "@/modules/finance/format";
import { formatPaise } from "@/modules/finance/money";
import { paymentGatewayFor } from "@/modules/service-accounts/providers";
import { requirePermission } from "@/modules/identity-access/context";
import {
  getMyChild,
  getMyChildFees,
  getMyChildWeekLearning,
  listMyChildReceipts,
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
  const [children, fees, receipts, tenant, week] = await Promise.all([
    listMyChildren(db, access),
    getMyChildFees(db, access, child.studentId),
    listMyChildReceipts(db, access, child.studentId),
    requireTenant(),
    getMyChildWeekLearning(db, access, child.studentId),
  ]);
  const others = children.filter((c) => c.studentId !== child.studentId);
  // Phase 49: "Pay online" only when the institute has a payment gateway switched on.
  const payOnline =
    (await paymentGatewayFor(db, access.tenantId)).kind !== "off";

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
      <h1 className="text-wrap-name text-2xl font-semibold">
        {child.fullName}
      </h1>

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
        aria-labelledby="attendance-heading"
        className="flex flex-col gap-3 border-t border-slate-300 pt-4"
      >
        <h2 id="attendance-heading" className="text-xl font-semibold">
          {m.attendanceHeading}
        </h2>
        {child.permittedAccess.includes("attendance") ? (
          <Link
            href={`/parent/children/${child.studentId}/attendance`}
            className="inline-flex min-h-11 items-center underline"
          >
            {m.attendanceLink}
          </Link>
        ) : (
          <Alert variant="info">{m.attendanceNotShared}</Alert>
        )}
      </section>

      <section
        aria-labelledby="timetable-heading"
        className="flex flex-col gap-3 border-t border-slate-300 pt-4"
      >
        <h2 id="timetable-heading" className="text-xl font-semibold">
          {messages.studentPortal.childTimetable}
        </h2>
        <Link
          href={`/parent/children/${child.studentId}/timetable`}
          className="inline-flex min-h-11 items-center underline"
        >
          {messages.studentPortal.childTimetableTitle.replace(
            "{name}",
            child.fullName,
          )}
        </Link>
        <Link
          href={`/parent/children/${child.studentId}/practice`}
          className="inline-flex min-h-11 items-center underline"
        >
          {messages.practice.childTitle.replace("{name}", child.fullName)}
        </Link>
        {child.permittedAccess.includes("homework") ? (
          <Link
            href={`/parent/children/${child.studentId}/history`}
            className="inline-flex min-h-11 items-center underline"
          >
            {messages.continuity.childTitle.replace("{name}", child.fullName)}
          </Link>
        ) : null}
        {child.permittedAccess.includes("results") ? (
          <Link
            href={`/parent/children/${child.studentId}/growth`}
            className="inline-flex min-h-11 items-center underline"
          >
            {messages.growthProfile.childTitle.replace(
              "{name}",
              child.fullName,
            )}
          </Link>
        ) : null}
        <Link
          href={`/parent/children/${child.studentId}/interests`}
          className="inline-flex min-h-11 items-center underline"
        >
          {messages.experience.interests.title}
        </Link>
        <Link
          href={`/parent/children/${child.studentId}/documents`}
          className="inline-flex min-h-11 items-center underline"
        >
          {messages.documents.familyTitle}
        </Link>
        <Link
          href={`/parent/children/${child.studentId}/pickups`}
          className="inline-flex min-h-11 items-center underline"
        >
          {messages.pickups.familyTitle}
        </Link>
      </section>

      {week ? (
        <section
          aria-labelledby="week-heading"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="week-heading" className="text-xl font-semibold">
            {messages.weekLearning.title}
          </h2>
          <p className="text-slate-700">
            {messages.weekLearning.since.replace(
              "{date}",
              formatDay(week.weekStart),
            )}
          </p>
          {week.items.length === 0 ? (
            <p className="text-slate-700">{messages.weekLearning.none}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {week.items.map((item) => (
                <li
                  key={`${item.subject}:${item.concept}`}
                  className="flex flex-col gap-1"
                >
                  <span className="font-medium">
                    {item.subject}: {item.concept}
                  </span>
                  {item.tipEn ? (
                    <span>
                      {messages.weekLearning.help} {item.tipEn}
                    </span>
                  ) : null}
                  {item.tipHi ? <span lang="hi">{item.tipHi}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {child.permittedAccess.includes("results") ? (
        <section
          aria-labelledby="results-heading"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="results-heading" className="text-xl font-semibold">
            {m.resultsTitle}
          </h2>
          <Link
            href={`/parent/results?child=${child.studentId}`}
            className="inline-flex min-h-11 items-center underline"
          >
            {m.resultsLink}
          </Link>
        </section>
      ) : null}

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
                {e.invoices.length === 0 ? (
                  <p>{m.noInvoices}</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {e.invoices.map((i) => (
                      <li
                        key={i.invoiceNumber}
                        className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-slate-300 px-4 py-3"
                      >
                        <div className="flex min-w-0 flex-col">
                          <span className="font-medium">
                            {formatPeriod(i.period)}
                          </span>
                          <span className="text-sm text-slate-700">
                            {m.invoiceLine
                              .replace("{invoice}", i.invoiceNumber)
                              .replace("{date}", formatDay(i.dueOn))}
                          </span>
                          <span className="text-sm text-slate-700">
                            {m.amountLine
                              .replace("{total}", formatPaise(i.totalPaise))
                              .replace("{paid}", formatPaise(i.paidPaise))}
                          </span>
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <span className="font-mono font-semibold">
                            {formatPaise(i.outstandingPaise)}
                          </span>
                          {payOnline && i.outstandingPaise > 0 ? (
                            <Link
                              href={`/parent/fees/pay/${i.invoiceId}?student=${child.studentId}`}
                              className="inline-flex min-h-11 items-center text-sm underline"
                            >
                              {messages.onlinePay.payOnline.replace(
                                "{amount}",
                                formatPaise(i.outstandingPaise),
                              )}
                            </Link>
                          ) : null}
                          {i.overdue ? (
                            <span className="rounded-full border border-red-700 bg-red-50 px-2 text-xs text-red-900">
                              {m.overdueBadge}
                            </span>
                          ) : i.outstandingPaise === 0 ? (
                            <span className="rounded-full border border-green-700 bg-green-50 px-2 text-xs text-green-900">
                              {m.paidBadge}
                            </span>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </>
        )}
      </section>

      {receipts ? (
        <section
          aria-labelledby="receipts-heading"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="receipts-heading" className="text-xl font-semibold">
            {m.receiptsHeading}
          </h2>
          {receipts.length === 0 ? (
            <p>{m.noReceipts}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {receipts.map((r) => (
                <li
                  key={r.paymentId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-300 px-4 py-3"
                >
                  <div className="flex min-w-0 flex-col">
                    <span className="font-mono font-semibold">
                      {formatPaise(r.amountPaise)}
                    </span>
                    <span className="text-sm text-slate-700">
                      {m.receiptLine
                        .replace("{date}", formatDay(r.receivedOn))
                        .replace("{program}", r.programName)}
                    </span>
                    {r.void ? (
                      <span className="text-sm font-medium text-red-800">
                        {m.voidReceipt}
                      </span>
                    ) : null}
                  </div>
                  {/* A plain link: the route answers with the PDF as a download, so no client code is needed. */}
                  <a
                    href={`/parent/children/${child.studentId}/receipts/${r.paymentId}`}
                    className="inline-flex min-h-11 items-center rounded-md border border-slate-400 px-4 font-medium"
                  >
                    {m.downloadReceipt.replace("{number}", r.receiptNumber)}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}
