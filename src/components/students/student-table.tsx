import Link from "next/link";
import { ButtonLink } from "@/components/ui/button";
import { Table } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import { formatDateOfBirth } from "@/modules/students/format";
import type { StudentRows } from "@/modules/students/student-list";

const m = messages.students;

const href = (query: Record<string, string>, page: number) => {
  const text = new URLSearchParams({
    ...query,
    ...(page > 1 ? { page: String(page) } : {}),
  }).toString();
  return text ? `/admin/students?${text}` : "/admin/students";
};

/** One page of the Students list, and the links to the next and previous one. */
export function StudentTable({
  list,
  withGuardians,
  searched,
  query,
}: {
  list: StudentRows;
  withGuardians: boolean;
  searched: boolean;
  /** What the page links keep in the address. */
  query: Record<string, string>;
}) {
  return (
    <>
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
        emptyTitle={searched ? m.noListMatches : m.noStudents}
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
            <ButtonLink variant="secondary" href={href(query, list.page - 1)}>
              {m.previousPage}
            </ButtonLink>
          ) : null}
          {list.hasNext ? (
            <ButtonLink variant="secondary" href={href(query, list.page + 1)}>
              {m.nextPage}
            </ButtonLink>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}
