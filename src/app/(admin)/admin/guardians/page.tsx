import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { parsePage } from "@/modules/students/format";
import { listGuardians } from "@/modules/students/guardians";
import { parseSearch } from "@/modules/students/validators";

const m = messages.students;

type SearchParams = Promise<{ q?: string; page?: string }>;

const href = (q: string | null, page: number) => {
  const query = new URLSearchParams();
  if (q) query.set("q", q);
  if (page > 1) query.set("page", String(page));
  const text = query.toString();
  return text ? `/admin/guardians?${text}` : "/admin/guardians";
};

export default async function GuardiansPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const access = await requirePermission("guardians.read");
  const params = await searchParams;
  const q = parseSearch(params.q);
  const list = await listGuardians(getDb(), access, {
    ...(q ? { search: q } : {}),
    page: parsePage(params.page),
  });
  const canCreate = can(access, "guardians.manage") && hasAllBranches(access);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.guardiansTitle}</h1>
        <p className="text-slate-700">{m.guardiansListIntro}</p>
      </div>

      {!hasAllBranches(access) ? (
        <Alert variant="info">{m.limitedNote}</Alert>
      ) : null}

      <div className="flex flex-wrap items-end gap-4">
        <form
          method="get"
          action="/admin/guardians"
          className="flex flex-wrap items-end gap-2"
        >
          <div className="flex flex-col gap-1">
            <label
              htmlFor="guardian-search"
              className="text-sm font-medium text-slate-900"
            >
              {m.searchLabel}
            </label>
            <input
              id="guardian-search"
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
              href="/admin/guardians"
              className="inline-flex min-h-11 items-center underline"
            >
              {m.clearSearch}
            </Link>
          ) : null}
        </form>
        {canCreate ? (
          <Link
            href="/admin/guardians/new"
            className="inline-flex min-h-11 items-center rounded-md bg-indigo-700 px-4 font-medium text-white hover:bg-indigo-800"
          >
            {m.newGuardian}
          </Link>
        ) : null}
      </div>

      <Table
        caption={m.guardiansTitle}
        headers={[m.colName, m.colPhone, ""]}
        emptyTitle={q ? m.noGuardianSearchMatches : m.noGuardians}
        rows={list.items.map((guardian) => [
          <span key="n" className="font-medium">
            {guardian.fullName}
          </span>,
          guardian.phone,
          <Link
            key="o"
            href={`/admin/guardians/${guardian.id}`}
            className="inline-flex min-h-11 items-center underline"
          >
            {m.open}
            <span className="sr-only"> {guardian.fullName}</span>
          </Link>,
        ])}
      />

      {list.page > 1 || list.hasNext ? (
        <nav className="flex gap-4" aria-label={m.guardiansTitle}>
          {list.page > 1 ? (
            <Link
              href={href(q, list.page - 1)}
              className="inline-flex min-h-11 items-center underline"
            >
              {m.previousPage}
            </Link>
          ) : null}
          {list.hasNext ? (
            <Link
              href={href(q, list.page + 1)}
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
