import { messages } from "@/lib/messages";
import type { NoticeView } from "@/modules/communications";

const m = messages.notices;

/** "Published", "Scheduled", "Ended", "Draft" or "Expired", as a small badge. */
export function NoticeStatusBadge({ notice }: { notice: NoticeView }) {
  const key = notice.scheduled
    ? "scheduled"
    : notice.ended
      ? "ended"
      : notice.status;
  const tone =
    key === "published"
      ? "border-green-700 bg-green-50 text-green-900"
      : key === "draft" || key === "scheduled"
        ? "border-amber-700 bg-amber-50 text-amber-950"
        : "border-slate-500 bg-slate-100 text-slate-900";
  return (
    <span
      className={`inline-flex rounded border px-2 py-0.5 text-sm font-medium ${tone}`}
    >
      {m.status[key]}
    </span>
  );
}

export function audienceSummary(notice: NoticeView): string {
  return notice.audiences
    .map((a) =>
      a.scope === "institute"
        ? m.scope.institute
        : `${m.scope[a.scope]}: ${a.label}`,
    )
    .join(" · ");
}
