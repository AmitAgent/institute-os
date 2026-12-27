import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { ApplicationStatusBadge } from "@/components/admissions/application-status-badge";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { APPLICATION_STATUSES } from "@/lib/db/schema/applications";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { APPLICATION_STATUS_LABELS } from "@/modules/admissions/application-format";
import { listApplications } from "@/modules/admissions/applications";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { requireTenant } from "@/modules/tenancy/current";
import { formatDate, parsePage } from "@/modules/students/format";

const m = messages.applications;

const href = (status: string | null, page: number) => {
  const query = new URLSearchParams();
  if (status) query.set("status", status);
  if (page > 1) query.set("page", String(page));
  const text = query.toString();
  return text
    ? `/admin/admissions/applications?${text}`
    : "/admin/admissions/applications";
};

export default async function ApplicationsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const access = await requirePermission("admissions.read");
  const tenant = await requireTenant();
  const params = await searchParams;
  const status = APPLICATION_STATUSES.find((v) => v === params.status) ?? null;
  const list = await listApplications(getDb(), access, {
    ...(status ? { status } : {}),
    page: parsePage(params.page),
  });
  const filters: { key: string | null; label: string }[] = [
    { key: null, label: m.filterAll },
    ...APPLICATION_STATUSES.map((value) => ({
      key: value,
      label: APPLICATION_STATUS_LABELS[value],
    })),
  ];
  const zone = tenant.settings.timezone;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={m.title} description={m.intro} />
      <nav className="flex flex-wrap gap-4">
        <Link
          href="/admin/admissions"
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {m.navEnquiries}
        </Link>
        {can(access, "admissions.manage") ? (
          <Link
            href="/admin/admissions/applications/new"
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {m.newApplication}
          </Link>
        ) : null}
      </nav>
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
          m.colPlace,
          m.colStatus,
          m.colStarted,
          "",
        ]}
        emptyTitle={m.empty}
        rows={list.items.map((application) => [
          <span key="c" className="font-medium">
            {application.applicantName}
          </span>,
          application.guardianName,
          [application.programName, application.branchName]
            .filter(Boolean)
            .join(" · ") || m.notChosen,
          <ApplicationStatusBadge key="s" status={application.status} />,
          formatDate(application.createdAt, zone),
          <Link
            key="o"
            href={`/admin/admissions/applications/${application.id}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {m.open}
            <span className="sr-only"> {application.applicantName}</span>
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
              {messages.students.previousPage}
            </Link>
          ) : null}
          {list.hasNext ? (
            <Link
              href={href(status, list.page + 1)}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {messages.students.nextPage}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
