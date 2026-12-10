import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { EMPLOYMENT_STATUS_LABELS, listStaff } from "@/modules/staff";
import { parsePage } from "@/modules/students/format";
import { parseSearch } from "@/modules/students/validators";

const m = messages.staff;

type SearchParams = Promise<{ q?: string; page?: string; archived?: string }>;

const href = (q: string | null, page: number, archived: boolean) => {
  const query = new URLSearchParams();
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
  const list = await listStaff(getDb(), access, {
    ...(q ? { search: q } : {}),
    page: parsePage(params.page),
    includeArchived: archived,
  });
  const canCreate = can(access, "staff.manage");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>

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
              className="text-sm font-medium text-slate-900"
            >
              {m.searchLabel}
            </label>
            <input
              id="staff-search"
              name="q"
              type="search"
              maxLength={100}
              defaultValue={q ?? ""}
              className="min-h-11 w-64 max-w-full rounded-md border border-slate-500 bg-white px-3 text-base text-slate-900"
            />
          </div>
          <button
            type="submit"
            className="inline-flex min-h-11 items-center rounded-md border border-slate-500 px-4 font-medium text-slate-900 hover:bg-slate-50"
          >
            {m.searchButton}
          </button>
          {q ? (
            <Link
              href={href(null, 1, archived)}
              className="inline-flex min-h-11 items-center underline"
            >
              {m.clearSearch}
            </Link>
          ) : null}
        </form>
        <Link
          href={href(q, 1, !archived)}
          className="inline-flex min-h-11 items-center underline"
        >
          {archived ? m.hideArchived : m.showArchived}
        </Link>
        {canCreate ? (
          <Link
            href="/admin/staff/new"
            className="inline-flex min-h-11 items-center rounded-md bg-indigo-700 px-4 font-medium text-white hover:bg-indigo-800"
          >
            {m.newStaff}
          </Link>
        ) : null}
      </div>

      <Table
        caption={m.title}
        headers={[
          m.colName,
          m.colBranch,
          m.colStatus,
          m.colExpertise,
          m.colAccount,
          "",
        ]}
        emptyTitle={q ? m.noSearchMatches : m.noStaff}
        rows={list.items.map((person) => [
          <span key="n" className="font-medium">
            {person.fullName}
            {person.archivedAt ? (
              <span className="ml-2 text-sm font-normal text-slate-700">
                ({m.archivedBadge})
              </span>
            ) : null}
          </span>,
          person.homeBranchName,
          EMPLOYMENT_STATUS_LABELS[person.employmentStatus],
          person.subjectExpertise ?? "—",
          person.linked ? m.linkedYes : m.linkedNo,
          <Link
            key="o"
            href={`/admin/staff/${person.id}`}
            className="inline-flex min-h-11 items-center underline"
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
              href={href(q, list.page - 1, archived)}
              className="inline-flex min-h-11 items-center underline"
            >
              {m.previousPage}
            </Link>
          ) : null}
          {list.hasNext ? (
            <Link
              href={href(q, list.page + 1, archived)}
              className="inline-flex min-h-11 items-center underline"
            >
              {m.nextPage}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
