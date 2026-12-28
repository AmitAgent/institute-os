import { redirect } from "next/navigation";
import {
  NumberResults,
  StudentSearchInput,
} from "@/components/students/number-results";
import { StudentSearchForm } from "@/components/students/student-search-form";
import { StudentTable } from "@/components/students/student-table";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { canImportStudents } from "@/modules/student-import";
import { parsePage } from "@/modules/students/format";
import {
  canSeeStudentGuardians,
  listStudentRows,
} from "@/modules/students/student-list";
import { countUnverifiedGuardians } from "@/modules/students/verify-queue";
import { parseSearch } from "@/modules/students/validators";
import { isPrivateSearch } from "@/lib/private-search";
import { searchStudentsAction } from "./actions-search";

const m = messages.students;

type SearchParams = Promise<{ q?: string; by?: string; page?: string }>;

export default async function StudentsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const access = await requirePermission("students.read");
  const params = await searchParams;
  const q = parseSearch(params.q);
  // An old address or bookmark with a phone or admission number in it is not used (Phase 111).
  if (isPrivateSearch(q)) redirect("/admin/students");
  // Results for a number are asked for by the browser, which alone knows the number.
  const byNumber = params.by === "number";
  const load = byNumber ? null : listStudentRows;
  const list = await load?.(getDb(), access, {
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

      <StudentSearchForm className="flex flex-wrap items-end gap-2">
        <div className="flex w-full flex-col gap-1 sm:w-96">
          <label htmlFor="student-search" className="text-sm font-medium">
            {withGuardians ? m.listSearchWithPhone : m.listSearch}
          </label>
          <StudentSearchInput
            id="student-search"
            name={q ?? ""}
            byNumber={byNumber}
          />
        </div>
        <Button type="submit" variant="secondary">
          {m.searchButton}
        </Button>
        {q || byNumber ? (
          <ButtonLink variant="ghost" href="/admin/students">
            {m.clearSearch}
          </ButtonLink>
        ) : null}
      </StudentSearchForm>

      {list ? (
        <StudentTable
          list={list}
          withGuardians={withGuardians}
          searched={q !== null}
          query={q ? { q } : {}}
        />
      ) : (
        <NumberResults
          page={parsePage(params.page)}
          withGuardians={withGuardians}
          search={searchStudentsAction}
        />
      )}
    </div>
  );
}
