import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { Button, ButtonLink } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { canImportStudents } from "@/modules/student-import";
import { formatDateOfBirth, parsePage } from "@/modules/students/format";
import {
  canSeeStudentGuardians,
  listStudentRows,
} from "@/modules/students/student-list";
import { countUnverifiedGuardians } from "@/modules/students/verify-queue";
import { parseSearch } from "@/modules/students/validators";

const m = messages.students;

type SearchParams = Promise<{ q?: string; page?: string }>;

const href = (q: string | null, page: number) => {
  const query = new URLSearchParams();
  if (q) query.set("q", q);
  if (page > 1) query.set("page", String(page));
  const text = query.toString();
  return text ? `/admin/students?${text}` : "/admin/students";
};

export default async function StudentsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const access = await requirePermission("students.read");
  const params = await searchParams;
  const q = parseSearch(params.q);
  const list = await listStudentRows(getDb(), access, {
    ...(q ? { search: q } : {}),
    page: parsePage(params.page),
  });
  const unverified = await countUnverifiedGuardians(getDb(), access);
  const withGuardians = canSeeStudentGuardians(access);
  const canCreate = can(access, "students.manage") && hasAllBranches(access);

  return (
    <div className="flex flex-col gap-stack">
      <PageHeader
        title={m.studentsTitle}
        description={m.studentsIntro}
        actions={
          <>
            {unverified > 0 ? (
              <ButtonLink variant="secondary" href="/admin/guardians/verify">
                {fill(messages.verifyGuardians.open, { count: unverified })}
              </ButtonLink>
            ) : null}
            {canCreate ? (
              <>
                {canImportStudents(access) ? (
                  <ButtonLink variant="secondary" href="/admin/students/import">
                    {messages.studentImport.open}
                  </ButtonLink>
                ) : null}
                <ButtonLink href="/admin/students/new">
                  {m.newStudent}
                </ButtonLink>
              </>
            ) : null}
          </>
        }
      />

      {!hasAllBranches(access) ? (
        <Alert variant="info">{m.limitedNote}</Alert>
      ) : null}

      <form
        method="get"
        action="/admin/students"
        className="flex flex-wrap items-end gap-2"
      >
        <div className="flex w-full flex-col gap-1 sm:w-96">
          <label htmlFor="student-search" className="text-sm font-medium">
            {withGuardians ? m.listSearchWithPhone : m.listSearch}
          </label>
          <Input
            id="student-search"
            name="q"
            type="search"
            maxLength={100}
            defaultValue={q ?? ""}
          />
        </div>
        <Button type="submit" variant="secondary">
          {m.searchButton}
        </Button>
        {q ? (
          <ButtonLink variant="ghost" href="/admin/students">
            {m.clearSearch}
          </ButtonLink>
        ) : null}
      </form>

      <Table
        caption={m.studentsTitle}
        headers={[
          m.colName,
          m.colGroup,
          m.colAdmissionNumber,
          m.colDob,
          ...(withGuardians ? [m.colGuardian] : []),
          "",
        ]}
        titleColumns={2}
        emptyTitle={q ? m.noListMatches : m.noStudents}
        rows={list.items.map((student) => [
          <span key="n" className="font-medium">
            {student.fullName}
          </span>,
          student.groups.length > 0 ? (
            student.groups.join(", ")
          ) : (
            <span key="g" className="text-ink-muted">
              {m.noGroup}
            </span>
          ),
          student.admissionNumber ? (
            <span key="a" className="whitespace-nowrap">
              {student.admissionNumber}
            </span>
          ) : (
            <span key="a" className="text-ink-muted">
              {m.noAdmissionNumber}
            </span>
          ),
          <span key="d" className="whitespace-nowrap">
            {formatDateOfBirth(student.dateOfBirth)}
          </span>,
          ...(withGuardians
            ? [
                student.guardian ? (
                  <span key="p" className="flex flex-col">
                    <span>{student.guardian.fullName}</span>
                    <span className="whitespace-nowrap text-ink-muted">
                      {student.guardian.phone}
                    </span>
                  </span>
                ) : (
                  <span key="p" className="text-ink-muted">
                    {m.noGuardian}
                  </span>
                ),
              ]
            : []),
          <Link
            key="o"
            href={`/admin/students/${student.id}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {m.open}
            <span className="sr-only"> {student.fullName}</span>
          </Link>,
        ])}
      />

      {list.page > 1 || list.hasNext ? (
        <nav className="flex gap-4" aria-label={m.studentsTitle}>
          {list.page > 1 ? (
            <ButtonLink variant="secondary" href={href(q, list.page - 1)}>
              {m.previousPage}
            </ButtonLink>
          ) : null}
          {list.hasNext ? (
            <ButtonLink variant="secondary" href={href(q, list.page + 1)}>
              {m.nextPage}
            </ButtonLink>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
