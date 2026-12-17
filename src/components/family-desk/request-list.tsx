import Link from "next/link";
import { EmptyState } from "@/components/ui/states";
import { messages } from "@/lib/messages";
import type { FamilyRequestSummary } from "@/modules/family-desk/requests";
import { formatDate } from "@/modules/students/format";

const m = messages.familyDesk;

/** A list of family requests, for staff (`/admin/requests/...`) or a parent (`/parent/requests/...`). */
export function RequestList({
  items,
  zone,
  base = "/admin/requests",
  forFamily = false,
}: {
  items: FamilyRequestSummary[];
  zone: string;
  base?: string;
  forFamily?: boolean;
}) {
  if (items.length === 0) return <EmptyState title={m.none} />;
  return (
    <ul className="flex flex-col gap-3">
      {items.map((r) => (
        <li
          key={r.id}
          className="flex flex-col gap-1 rounded-md border border-slate-300 p-3"
        >
          <p className="flex flex-wrap items-center gap-2">
            <Link
              href={`${base}/${r.id}`}
              className="inline-flex min-h-11 items-center font-medium underline"
            >
              {r.subject}
            </Link>
            <span className="rounded bg-slate-100 px-2 text-sm">
              {m.kinds[r.kind]}
            </span>
            <span className="rounded bg-slate-100 px-2 text-sm">
              {m.statuses[r.status]}
            </span>
            {r.priority === "high" || r.priority === "urgent" ? (
              <span className="rounded bg-amber-100 px-2 text-sm">
                {m.priorities[r.priority]}
              </span>
            ) : null}
            {r.overdue ? (
              <span className="rounded bg-red-100 px-2 text-sm font-medium text-red-900">
                {m.overdue}
              </span>
            ) : null}
          </p>
          <p className="text-sm text-slate-700">
            {[
              forFamily ? null : r.guardianName,
              r.studentName,
              m.categories[r.category],
              forFamily
                ? null
                : r.assignedName
                  ? m.assignedTo.replace("{name}", r.assignedName)
                  : m.unassigned,
              m.due.replace("{date}", formatDate(r.dueAt, zone)),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </li>
      ))}
    </ul>
  );
}
