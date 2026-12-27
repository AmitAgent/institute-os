import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { cardClass } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { ReactNode } from "react";
import { messages } from "@/lib/messages";

const m = messages.continuity;

/** The parts of a history entry this list shows; staff-only fields are simply absent for families. */
export type ShownEntry = {
  on: string;
  kind: keyof typeof m.kinds;
  subject: string | null;
  title: string;
  status: keyof typeof m.statuses | null;
  source: keyof typeof m.sources | null;
  note: string;
  comment: string;
  excusedReason: string | null;
  internalNote?: string;
  context?: string;
  corrects?: { note: string; reason: string }[];
  withdrawn?: string | null;
  itemId?: string;
};

/** Work a student or family may still mark handed in: the teacher has not reviewed or excused it. */
export const canHandIn = (e: ShownEntry) =>
  e.kind === "homework" &&
  !!e.itemId &&
  (e.status === "not_recorded" ||
    e.status === "pending" ||
    e.status === "not_attempted" ||
    e.status === "submitted");

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "");

export const dayLabel = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/**
 * A dated list of what happened. Each status is its own label; nothing is added up, ranked or coloured as good or bad.
 * `action` lets a portal put a hand-in form under an entry.
 */
export function HistoryList({
  entries,
  action,
}: {
  entries: ShownEntry[];
  action?: (entry: ShownEntry) => ReactNode;
}) {
  if (entries.length === 0) return <p className="text-ink-muted">{m.none}</p>;
  const days = [...new Set(entries.map((e) => e.on))];
  return (
    <ol className="flex flex-col gap-5">
      {days.map((day) => (
        <li key={day} className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{dayLabel(day)}</h2>
          <ul className="flex flex-col gap-2">
            {entries
              .filter((e) => e.on === day)
              .map((e, i) => (
                <li
                  key={`${e.kind}-${e.itemId ?? i}`}
                  className={cn(cardClass, "flex flex-col gap-1")}
                >
                  <p className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
                    <Badge>{m.kinds[e.kind]}</Badge>
                    {e.subject ? <span>{e.subject}</span> : null}
                    {e.status ? (
                      <Badge className="bg-surface">
                        {m.statuses[e.status]}
                      </Badge>
                    ) : null}
                    {e.source && e.kind !== "observation" ? (
                      <span>{m.sources[e.source]}</span>
                    ) : null}
                  </p>
                  <p
                    className={
                      e.withdrawn
                        ? "text-wrap-name text-ink-muted line-through"
                        : "text-wrap-name"
                    }
                  >
                    {e.title}
                  </p>
                  {e.context ? (
                    <p className="text-sm">
                      {fill(m.context, { context: e.context })}
                    </p>
                  ) : null}
                  {e.note ? (
                    <p className="text-sm">{fill(m.note, { note: e.note })}</p>
                  ) : null}
                  {e.comment ? (
                    <p className="text-sm">
                      {fill(m.comment, { comment: e.comment })}
                    </p>
                  ) : null}
                  {e.excusedReason ? (
                    <p className="text-sm">
                      {fill(m.excusedReason, { reason: e.excusedReason })}
                    </p>
                  ) : null}
                  {e.internalNote ? (
                    <p className="text-sm text-ink-muted">
                      {fill(m.internalNote, { note: e.internalNote })}
                    </p>
                  ) : null}
                  {e.withdrawn ? (
                    <p className="text-sm">
                      {fill(m.withdrawn, { reason: e.withdrawn })}
                    </p>
                  ) : null}
                  {e.corrects?.map((c, j) => (
                    <p key={j} className="text-sm text-ink-muted">
                      {fill(m.corrected, { reason: c.reason, note: c.note })}
                    </p>
                  ))}
                  {action ? action(e) : null}
                </li>
              ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

/** The filter form (GET), shared by the staff and family pages. */
export function HistoryFilters({
  subjects,
  subjectId,
  from,
  to,
  since,
  hidden = {},
}: {
  subjects: { id: string; name: string }[];
  subjectId: string | null;
  from: string;
  to: string;
  since: boolean;
  hidden?: Record<string, string>;
}) {
  return (
    <form method="get" className="flex flex-wrap items-end gap-3">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <label className="flex flex-col gap-1 text-sm">
        {m.subject}
        <Select name="subject" defaultValue={subjectId ?? ""}>
          <option value="">{m.allSubjects}</option>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {m.from}
        <Input type="date" name="from" defaultValue={from} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {m.to}
        <Input type="date" name="to" defaultValue={to} />
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          name="since"
          value="last_class"
          defaultChecked={since}
        />
        {m.sinceLastClass}
      </label>
      <Button type="submit" variant="secondary">
        {m.show}
      </Button>
    </form>
  );
}
