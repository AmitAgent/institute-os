import { cn } from "@/lib/cn";
import { cardClass } from "@/components/ui/card";
import { Badge, type Tone } from "@/components/ui/badge";
import Link from "next/link";
import { EmptyState } from "@/components/ui/states";
import { messages } from "@/lib/messages";
import type { FamilyRequestSummary } from "@/modules/family-desk/requests";
import { formatDate } from "@/modules/students/format";

const m = messages.familyDesk;

/** Every state is also written out, so the colour only helps to find it. */
export const REQUEST_TONES: Record<FamilyRequestSummary["status"], Tone> = {
  open: "info",
  in_progress: "warning",
  resolved: "success",
  closed: "neutral",
};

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
        <li key={r.id} className={cn(cardClass, "flex flex-col gap-1")}>
          <p className="flex flex-wrap items-center gap-2">
            <Link
              href={`${base}/${r.id}`}
              className="inline-flex min-h-11 items-center font-medium font-medium text-brand underline underline-offset-4"
            >
              {r.subject}
            </Link>
            <Badge>{m.kinds[r.kind]}</Badge>
            <Badge tone={REQUEST_TONES[r.status]}>{m.statuses[r.status]}</Badge>
            {r.priority === "high" || r.priority === "urgent" ? (
              <Badge tone="warning">{m.priorities[r.priority]}</Badge>
            ) : null}
            {r.overdue ? <Badge tone="danger">{m.overdue}</Badge> : null}
          </p>
          <p className="text-sm text-ink-muted">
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
