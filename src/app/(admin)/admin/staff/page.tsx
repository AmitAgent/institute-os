import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import {
  EMPLOYMENT_STATUS_LABELS,
  listStaff,
  parseStaffType,
  staffTypeLabel,
  staffTypeOptions,
  type StaffType,
} from "@/modules/staff";
import { parsePage } from "@/modules/students/format";
import { parseSearch } from "@/modules/students/validators";

const m = messages.staff;

type SearchParams = Promise<{
  q?: string;
  page?: string;
  archived?: string;
  type?: string;
}>;

const href = (
  q: string | null,
  page: number,
  archived: boolean,
  type: StaffType | undefined,
) => {
  const query = new URLSearchParams();
  if (type) query.set("type", type);
  if (q) query.set("q", q);
  if (archived) query.set("archived", "1");
  if (page > 1) query.set("page", String(page));
  const text = query.toString();
  return text ? `/admin/staff?${text}` : "/admin/staff";
};

export default async function StaffPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const access = await requirePermission("staff.read");
  const params = await searchParams;
  const q = parseSearch(params.q);
  const archived = params.archived === "1";
  const type = parseStaffType(params.type);
  const list = await listStaff(getDb(), access, {
    ...(q ? { search: q } : {}),
    page: parsePage(params.page),
    includeArchived: archived,
    staffType: type,
  });
  const canCreate = can(access, "staff.manage");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={m.title} description={m.intro} />

      {!hasAllBranches(access) ? (
        <Alert variant="info">{m.limitedNote}</Alert>
      ) : null}

      <div className="flex flex-wrap items-end gap-4">
        <form
          method="get"
          action="/admin/staff"
          className="flex flex-wrap items-end gap-2"
        >
          {archived ? <input type="hidden" name="archived" value="1" /> : null}
          <div className="flex flex-col gap-1">
            <label
              htmlFor="staff-search"
              className="text-sm font-medium text-ink"
            >
              {m.searchLabel}
            </label>
            <input
              id="staff-search"
              name="q"
              type="search"
              maxLength={100}
              defaultValue={q ?? ""}
              className="min-h-11 w-64 max-w-full rounded-control border border-line-strong bg-surface px-3 text-base text-ink"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label
              htmlFor="staff-type"
              className="text-sm font-medium text-ink"
            >
              {m.filterType}
            </label>
            <select
              key={type ?? ""}
              id="staff-type"
              name="type"
              defaultValue={type ?? ""}
              className="min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base text-ink"
            >
              <option value="">{m.allTypes}</option>
              {staffTypeOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className={buttonClass("secondary")}>
            {m.searchButton}
          </button>
          {q ? (
            <Link
              href={href(null, 1, archived, type)}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {m.clearSearch}
            </Link>
          ) : null}
        </form>
        <Link
          href={href(q, 1, !archived, type)}
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {archived ? m.hideArchived : m.showArchived}
        </Link>
        {canCreate ? (
          <Link href="/admin/staff/new" className={buttonClass("primary")}>
            {m.newStaff}
          </Link>
        ) : null}
      </div>

      <Table
        caption={m.title}
        headers={[
          m.colName,
          m.colType,
          m.colBranch,
          m.colStatus,
          m.colExpertise,
          m.colAccount,
          "",
        ]}
        emptyTitle={q || type ? m.noSearchMatches : m.noStaff}
        rows={list.items.map((person) => [
          <span key="n" className="font-medium">
            {person.fullName}
            {person.archivedAt ? (
              <span className="ml-2 text-sm font-normal text-ink-muted">
                ({m.archivedBadge})
              </span>
            ) : null}
          </span>,
          staffTypeLabel(person.staffType, person.staffTypeOther),
          person.homeBranchName,
          EMPLOYMENT_STATUS_LABELS[person.employmentStatus],
          person.subjectExpertise ?? "—",
          person.linked ? m.linkedYes : m.linkedNo,
          <Link
            key="o"
            href={`/admin/staff/${person.id}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {m.open}
            <span className="sr-only"> {person.fullName}</span>
          </Link>,
        ])}
      />

      {list.page > 1 || list.hasNext ? (
        <nav className="flex gap-4" aria-label={m.title}>
          {list.page > 1 ? (
            <Link
              href={href(q, list.page - 1, archived, type)}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {m.previousPage}
            </Link>
          ) : null}
          {list.hasNext ? (
            <Link
              href={href(q, list.page + 1, archived, type)}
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
