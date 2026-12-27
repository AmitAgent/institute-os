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
      ? "border-success-line bg-success-soft text-success"
      : key === "draft" || key === "scheduled"
        ? "border-warning-line bg-warning-soft text-warning"
        : "border-line-strong bg-sunken text-ink";
  return (
    <span
      className={`inline-flex rounded-badge border px-2 py-0.5 text-sm font-medium ${tone}`}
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
