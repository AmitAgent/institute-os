import Link from "next/link";
import { EmptyState } from "@/components/ui/states";
import { messages } from "@/lib/messages";
import {
  formatAttendanceDate,
  formatCounts,
  type SessionSummary,
} from "@/modules/attendance";

const m = messages.attendance;

/** Registers as tappable cards (one column, works on a phone). */
export function SessionCards({
  sessions,
  empty,
  showBranch = false,
}: {
  sessions: SessionSummary[];
  empty: string;
  showBranch?: boolean;
}) {
  if (sessions.length === 0) return <EmptyState title={empty} body="" />;
  return (
    <ul className="flex flex-col gap-2">
      {sessions.map((s) => (
        <li key={s.id}>
          <Link
            href={`/admin/attendance/sessions/${s.id}`}
            className="flex min-h-11 flex-col gap-1 rounded-card border border-line bg-surface p-3 shadow-card hover:bg-sunken"
          >
            <span className="font-medium">
              {s.groupLabel} · {s.sessionLabel}
            </span>
            <span className="text-sm text-ink-muted">
              {formatAttendanceDate(s.sessionDate)}
              {showBranch ? ` · ${s.branchName}` : ""} ·{" "}
              {m.sessionStatus[s.status]}
              {s.corrections > 0
                ? ` · ${m.colCorrections}: ${s.corrections}`
                : ""}
            </span>
            <span className="text-sm text-ink-muted">
              {formatCounts(s.counts)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
