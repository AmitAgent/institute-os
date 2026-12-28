import { ButtonLink, buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { parsePage } from "@/modules/students/format";
import { listGuardians } from "@/modules/students/guardians";
import { countUnverifiedGuardians } from "@/modules/students/verify-queue";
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
  const unverified = await countUnverifiedGuardians(getDb(), access);
  const canCreate = can(access, "guardians.manage") && hasAllBranches(access);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={m.guardiansTitle}
        description={m.guardiansListIntro}
        actions={
          unverified > 0 ? (
            <ButtonLink variant="secondary" href="/admin/guardians/verify">
              {fill(messages.verifyGuardians.open, { count: unverified })}
            </ButtonLink>
          ) : null
        }
      />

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
              className="text-sm font-medium text-ink"
            >
              {m.searchLabel}
            </label>
            <input
              id="guardian-search"
              name="q"
              type="search"
              maxLength={100}
              defaultValue={q ?? ""}
              className="min-h-11 w-64 max-w-full rounded-control border border-line-strong bg-surface px-3 text-base text-ink"
            />
          </div>
          <button type="submit" className={buttonClass("secondary")}>
            {m.searchButton}
          </button>
          {q ? (
            <Link
              href="/admin/guardians"
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {m.clearSearch}
            </Link>
          ) : null}
        </form>
        {canCreate ? (
          <Link href="/admin/guardians/new" className={buttonClass("primary")}>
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
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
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
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
            >
              {m.previousPage}
            </Link>
          ) : null}
          {list.hasNext ? (
            <Link
              href={href(q, list.page + 1)}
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
