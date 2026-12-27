import { cn } from "@/lib/cn";
import Link from "next/link";
import {
  CalendarCheck,
  CalendarDays,
  DoorOpen,
  GraduationCap,
  Heart,
  History,
  IdCard,
  Sprout,
  Target,
} from "lucide-react";
import { Tabs } from "@/components/ui/tabs";
import { Card } from "@/components/ui/card";
import { ButtonLink, buttonClass } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { RowLinks } from "@/components/portal/row-links";
import { MoneyTile } from "@/components/finance/money-tile";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatDay, formatPeriod } from "@/modules/finance/format";
import { addPaise, formatPaise } from "@/modules/finance/money";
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

  const base = `/parent/children/${child.studentId}`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        back={{ href: "/parent", label: m.backToChildren }}
        title={child.fullName}
      />
      {others.length > 0 ? (
        <Tabs
          label={m.childrenNav}
          items={children.map((c) => ({
            href: `/parent/children/${c.studentId}`,
            label: c.fullName,
            current: c.studentId === child.studentId,
          }))}
        />
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card id="details-heading" title={m.detailsHeading}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
            <dt className="text-ink-muted">{m.admissionNumber}</dt>
            <dd className="num">{child.admissionNumber ?? m.notGiven}</dd>
            <dt className="text-ink-muted">{m.dateOfBirth}</dt>
            <dd className="num">{formatDateOfBirth(child.dateOfBirth)}</dd>
            <dt className="text-ink-muted">{m.relationship}</dt>
            <dd>{RELATIONSHIP_LABELS[child.relationshipType]}</dd>
          </dl>
        </Card>

        <Card id="programs-heading" title={m.enrollmentsHeading}>
          {child.enrollments.length === 0 ? (
            <p>{m.noEnrollments}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line *:first:pt-0 *:last:pb-0">
              {child.enrollments.map((e) => (
                <li key={e.enrollmentId} className="py-row">
                  <p className="font-medium">
                    {e.branchName} · {e.programName}
                  </p>
                  <p className="text-sm text-ink-muted">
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
        </Card>
      </div>

      <nav aria-label={m.childLinks} className="flex flex-col gap-3">
        <RowLinks
          columns
          items={[
            ...(child.permittedAccess.includes("attendance")
              ? [
                  {
                    href: `${base}/attendance`,
                    icon: CalendarCheck,
                    title: m.attendanceLink,
                  },
                ]
              : []),
            ...(child.permittedAccess.includes("results")
              ? [
                  {
                    href: `/parent/results?child=${child.studentId}`,
                    icon: GraduationCap,
                    title: m.resultsLink,
                  },
                ]
              : []),
            {
              href: `${base}/timetable`,
              icon: CalendarDays,
              title: messages.studentPortal.childTimetable,
            },
            {
              href: `${base}/practice`,
              icon: Target,
              title: messages.practice.title,
            },
            ...(child.permittedAccess.includes("homework")
              ? [
                  {
                    href: `${base}/history`,
                    icon: History,
                    title: messages.continuity.familyTitle,
                  },
                ]
              : []),
            ...(child.permittedAccess.includes("results")
              ? [
                  {
                    href: `${base}/growth`,
                    icon: Sprout,
                    title: messages.growthProfile.familyTitle,
                  },
                ]
              : []),
            {
              href: `${base}/interests`,
              icon: Heart,
              title: messages.experience.interests.title,
            },
            {
              href: `${base}/documents`,
              icon: IdCard,
              title: messages.documents.familyTitle,
            },
            {
              href: `${base}/pickups`,
              icon: DoorOpen,
              title: messages.pickups.familyTitle,
            },
          ]}
        />
        {child.permittedAccess.includes("attendance") ? null : (
          <Alert variant="info">{m.attendanceNotShared}</Alert>
        )}
      </nav>

      {week ? (
        <Card
          id="week-heading"
          title={messages.weekLearning.title}
          description={messages.weekLearning.since.replace(
            "{date}",
            formatDay(week.weekStart),
          )}
        >
          {week.items.length === 0 ? (
            <p>{messages.weekLearning.none}</p>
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
        </Card>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card
          id="fees-heading"
          title={m.feesHeading}
          description={
            fees ? m.feesAsOf.replace("{date}", formatDay(fees.asOf)) : null
          }
        >
          {!fees ? (
            <Alert variant="info">{m.feesNotShared}</Alert>
          ) : (
            fees.enrollments.map((e) => (
              <div key={e.enrollmentId} className="flex flex-col gap-3">
                <h3 className="font-semibold">
                  {e.branchName} · {e.programName}
                </h3>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-48 flex-1">
                    <dl
                      className={cn(
                        "grid gap-3",
                        e.overduePaise > 0 &&
                          e.outstandingPaise !== e.overduePaise &&
                          "grid-cols-2",
                      )}
                    >
                      {e.outstandingPaise !== e.overduePaise ||
                      e.overduePaise === 0 ? (
                        <MoneyTile
                          label={m.outstanding}
                          paise={e.outstandingPaise}
                        />
                      ) : null}
                      {e.overduePaise > 0 ? (
                        <MoneyTile
                          label={m.overdue}
                          paise={e.overduePaise}
                          tone="danger"
                        />
                      ) : null}
                    </dl>
                  </div>
                  {payOnline && e.overdueInvoices.length > 0 ? (
                    <ButtonLink
                      href={`/parent/fees/pay/overdue?student=${child.studentId}&enrollment=${e.enrollmentId}`}
                      className="max-sm:w-full"
                    >
                      {messages.onlinePay.payOnline.replace(
                        "{amount}",
                        formatPaise(
                          addPaise(
                            ...e.overdueInvoices.map((i) => i.outstandingPaise),
                          ),
                        ),
                      )}
                    </ButtonLink>
                  ) : null}
                </div>
                {e.invoices.length === 0 ? (
                  <p>{m.noInvoices}</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-line *:first:pt-0 *:last:pb-0">
                    {e.invoices.map((i) => (
                      <li
                        key={i.invoiceNumber}
                        className="flex flex-col gap-2 py-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 flex-col">
                            <span className="font-medium">
                              {formatPeriod(i.period)}
                            </span>
                            <span className="text-sm text-ink-muted">
                              {m.invoiceLine
                                .replace("{invoice}", i.invoiceNumber)
                                .replace("{date}", formatDay(i.dueOn))}
                            </span>
                            <span className="num text-sm text-ink-muted">
                              {m.amountLine
                                .replace("{total}", formatPaise(i.totalPaise))
                                .replace("{paid}", formatPaise(i.paidPaise))}
                            </span>
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1">
                            <span className="num font-semibold">
                              {formatPaise(i.outstandingPaise)}
                            </span>
                            {i.overdue ? (
                              <Badge tone="danger">{m.overdueBadge}</Badge>
                            ) : i.outstandingPaise === 0 ? (
                              <Badge tone="success">{m.paidBadge}</Badge>
                            ) : null}
                          </div>
                        </div>
                        {payOnline && i.outstandingPaise > 0 ? (
                          <Link
                            href={`/parent/fees/pay/${i.invoiceId}?student=${child.studentId}`}
                            className="inline-flex min-h-11 items-center self-start text-sm font-medium text-brand underline underline-offset-4"
                          >
                            {messages.onlinePay.payOnline.replace(
                              "{amount}",
                              formatPaise(i.outstandingPaise),
                            )}
                          </Link>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))
          )}
        </Card>

        {receipts ? (
          <Card id="receipts-heading" title={m.receiptsHeading}>
            {receipts.length === 0 ? (
              <p>{m.noReceipts}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line *:first:pt-0 *:last:pb-0">
                {receipts.map((r) => (
                  <li
                    key={r.paymentId}
                    className="flex flex-wrap items-center justify-between gap-2 py-3"
                  >
                    <div className="flex min-w-0 flex-col">
                      <span className="num font-semibold">
                        {formatPaise(r.amountPaise)}
                      </span>
                      <span className="text-sm text-ink-muted">
                        {m.receiptLine
                          .replace("{date}", formatDay(r.receivedOn))
                          .replace("{program}", r.programName)}
                      </span>
                      {r.void ? (
                        <span className="text-sm font-medium text-danger">
                          {m.voidReceipt}
                        </span>
                      ) : null}
                    </div>
                    {/* A plain link: the route answers with the PDF as a download, so no client code is needed. */}
                    <a
                      href={`/parent/children/${child.studentId}/receipts/${r.paymentId}`}
                      className={buttonClass("secondary")}
                    >
                      {m.downloadReceipt.replace("{number}", r.receiptNumber)}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ) : null}
      </div>
    </div>
  );
}
