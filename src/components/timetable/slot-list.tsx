import { Badge } from "@/components/exams/exam-parts";
import { messages } from "@/lib/messages";
import type { SlotView } from "@/modules/timetable";

const m = messages.timetablePlan;
const tone = { draft: "amber", published: "green", retired: "slate" } as const;

/** Slots grouped by weekday; each row can carry actions (remove a draft, retire a published slot). */
export function SlotList({
  slots,
  showGroup = false,
  actions,
}: {
  slots: SlotView[];
  showGroup?: boolean;
  actions?: (slot: SlotView) => React.ReactNode;
}) {
  const days = [...new Set(slots.map((s) => s.weekday))];
  return (
    <div className="flex flex-col gap-4">
      {days.map((day) => (
        <section key={day} className="flex flex-col gap-2">
          <h3 className="font-semibold">{m.weekdays[day]}</h3>
          <ul className="flex flex-col gap-2">
            {slots
              .filter((s) => s.weekday === day)
              .map((s) => (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line p-3 bg-surface"
                >
                  <span className="flex flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      {s.startsAt}–{s.endsAt}
                      {showGroup ? (
                        <span className="text-wrap-name">{s.groupLabel}</span>
                      ) : null}
                      <Badge tone={tone[s.status]}>{m.status[s.status]}</Badge>
                    </span>
                    <span className="text-sm text-ink-muted">
                      {[s.subjectName, s.staffName, s.classroomName]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  {actions?.(s)}
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
