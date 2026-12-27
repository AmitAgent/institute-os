import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { EnquiryStatusBadge } from "@/components/admissions/status-badge";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { ENQUIRY_STATUSES } from "@/lib/db/schema/admissions";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  STATUS_LABELS,
  formatReceived,
  parsePage,
} from "@/modules/admissions/format";
import { listEnquiries } from "@/modules/admissions/staff";
import { listDueFollowups } from "@/modules/family-desk";
import { requirePermission } from "@/modules/identity-access/context";
import { hasAllBranches } from "@/modules/identity-access/policy";
import { requireTenant } from "@/modules/tenancy/current";

const m = messages.admissions;

type SearchParams = Promise<{ status?: string; page?: string }>;

const href = (status: string | null, page: number) => {
  const query = new URLSearchParams();
  if (status) query.set("status", status);
  if (page > 1) query.set("page", String(page));
  const text = query.toString();
  return text ? `/admin/admissions?${text}` : "/admin/admissions";
};

export default async function AdmissionsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const access = await requirePermission("admissions.read");
  const tenant = await requireTenant();
  const params = await searchParams;
  const status =
    ENQUIRY_STATUSES.find((value) => value === params.status) ?? null;
  const [list, due] = await Promise.all([
    listEnquiries(getDb(), access, {
      ...(status ? { status } : {}),
      page: parsePage(params.page),
    }),
    listDueFollowups(getDb(), access),
  ]);
  const d = messages.familyDesk;

  const filters: { key: string | null; label: string }[] = [
    { key: null, label: m.filterAll },
    ...ENQUIRY_STATUSES.map((value) => ({
      key: value,
      label: STATUS_LABELS[value],
    })),
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={m.title} description={m.intro} />

      <nav className="flex flex-wrap gap-4">
        <Link
          href="/admin/admissions/applications"
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {messages.applications.navApplications}
        </Link>
      </nav>

      <section aria-labelledby="due-heading" className="flex flex-col gap-2">
        <h2 id="due-heading" className="text-lg font-semibold">
          {d.dueHeading}
        </h2>
        {due.length === 0 ? (
          <p>{d.dueNone}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {due.map((f) => (
              <li
                key={f.enquiryId}
                className="flex flex-wrap items-center gap-2"
              >
                <Link
                  href={`/admin/admissions/${f.enquiryId}`}
                  className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                >
                  {d.dueLine
                    .replace("{child}", f.childName)
                    .replace("{guardian}", f.guardianName)
                    .replace("{date}", f.dueOn)}
                </Link>
                {f.assignedName ? <span>· {f.assignedName}</span> : null}
                {f.overdue ? (
                  <span className="rounded-badge bg-danger-soft px-2 text-sm font-medium text-danger">
                    {d.overdue}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {!hasAllBranches(access) ? (
        <Alert variant="info">{m.limitedNote}</Alert>
      ) : null}

      <nav aria-label={m.filterLabel} className="flex flex-wrap gap-2">
        {filters.map((filter) => {
          const current = filter.key === status;
          return (
            <Link
              key={filter.key ?? "all"}
              href={href(filter.key, 1)}
              aria-current={current ? "page" : undefined}
              className={
                current
                  ? "inline-flex min-h-11 items-center rounded-control border border-brand bg-brand-soft px-4 font-medium text-brand"
                  : "inline-flex min-h-11 items-center rounded-control border border-line-strong px-4 text-ink hover:bg-sunken"
              }
            >
              {filter.label}
            </Link>
          );
        })}
      </nav>

      <Table
        caption={m.title}
        headers={[
          m.colChild,
          m.colGuardian,
          m.colInterest,
          m.colStatus,
          m.colReceived,
          "",
        ]}
        emptyTitle={m.noEnquiries}
        rows={list.items.map((enquiry) => [
          <span key="c" className="font-medium">
            {enquiry.childName}
          </span>,
          enquiry.guardianName,
          [enquiry.programName, enquiry.branchName]
            .filter(Boolean)
            .join(" · ") || m.noInterest,
          <EnquiryStatusBadge key="s" status={enquiry.status} />,
          formatReceived(enquiry.createdAt, tenant.settings.timezone),
          <Link
            key="o"
            href={`/admin/admissions/${enquiry.id}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {m.open}
            <span className="sr-only"> {enquiry.childName}</span>
          </Link>,
        ])}
      />

      {list.page > 1 || list.hasNext ? (
        <nav className="flex gap-4" aria-label={m.title}>
          {list.page > 1 ? (
            <Link
              href={href(status, list.page - 1)}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {m.previousPage}
            </Link>
          ) : null}
          {list.hasNext ? (
            <Link
              href={href(status, list.page + 1)}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {m.nextPage}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
