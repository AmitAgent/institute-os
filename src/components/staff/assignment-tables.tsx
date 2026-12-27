import Link from "next/link";
import { EndAssignmentForm } from "@/components/staff/staff-forms";
import type { FormAction } from "@/components/organisation/action-form";
import { Table } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import {
  TEACHER_KIND_LABELS,
  formatStaffDate,
  type StaffAssignmentView,
  type TeacherAssignmentView,
} from "@/modules/staff";

const m = messages.staff;

/**
 * Teacher assignments as a table. `show` picks the identifying column: the teacher (section and batch pages) or the
 * class or batch (staff profile). Passing `endAction` adds an End form per row; the action checks permission again.
 */
export function TeacherAssignmentTable({
  rows,
  show,
  endAction,
}: {
  rows: TeacherAssignmentView[];
  show: "teacher" | "group";
  endAction?: FormAction;
}) {
  const headers = [
    show === "teacher" ? m.colName : m.colGroup,
    m.colRole,
    m.colSubject,
    m.colFrom,
    m.colUntil,
    ...(endAction ? [""] : []),
  ];
  return (
    <Table
      caption={m.teachingHeading}
      headers={headers}
      emptyTitle={show === "teacher" ? m.teachersEmpty : m.teachingEmpty}
      rows={rows.map((row) => [
        show === "teacher" ? (
          <Link
            key="n"
            href={`/admin/staff/${row.staffId}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {row.staffName}
          </Link>
        ) : row.sectionId ? (
          <Link
            key="g"
            href={`/admin/academics/sections/${row.sectionId}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {row.groupLabel}
          </Link>
        ) : (
          <Link
            key="g"
            href={`/admin/academics/coaching/batches/${row.batchId}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {row.groupLabel}
          </Link>
        ),
        TEACHER_KIND_LABELS[row.kind],
        row.subjectName ?? "—",
        formatStaffDate(row.startsOn),
        formatStaffDate(row.endsOn, m.openEnded),
        ...(endAction
          ? [
              <EndAssignmentForm
                key="e"
                action={endAction}
                assignmentId={row.id}
                label={show === "teacher" ? row.staffName : row.groupLabel}
              />,
            ]
          : []),
      ])}
    />
  );
}

/** Where a staff member works, as a table, with an optional End form per row. */
export function StaffAssignmentTable({
  rows,
  endAction,
}: {
  rows: StaffAssignmentView[];
  endAction?: FormAction;
}) {
  return (
    <Table
      caption={m.pairsHeading}
      headers={[m.colPair, m.colFrom, m.colUntil, ...(endAction ? [""] : [])]}
      emptyTitle={m.pairsEmpty}
      rows={rows.map((row) => {
        const label = `${row.branchName} · ${row.programName}`;
        return [
          label,
          formatStaffDate(row.startsOn),
          formatStaffDate(row.endsOn, m.openEnded),
          ...(endAction
            ? [
                <EndAssignmentForm
                  key="e"
                  action={endAction}
                  assignmentId={row.id}
                  label={label}
                />,
              ]
            : []),
        ];
      })}
    />
  );
}
