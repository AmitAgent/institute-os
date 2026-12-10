import { SCHEDULE_KINDS, type ScheduleKind } from "@/lib/db/schema/finance";
import { messages } from "@/lib/messages";

const m = messages.fees;

export { SCHEDULE_KINDS, type ScheduleKind };

/** "Every month", "Every 3 months", "One time". Never assumes monthly: the interval is data. */
export function describeSchedule(
  kind: ScheduleKind,
  intervalMonths: number | null,
  dueDay: number | null,
): string {
  const base =
    kind === "one_time"
      ? m.scheduleOneTime
      : intervalMonths === 1
        ? m.scheduleEveryMonth
        : m.scheduleEveryMonths.replace("{n}", String(intervalMonths ?? ""));
  return dueDay
    ? `${base} · ${m.dueOnDay.replace("{day}", String(dueDay))}`
    : base;
}

/** Choices for the schedule field. Built on the server and passed down. */
export const scheduleKindOptions = SCHEDULE_KINDS.map((value) => ({
  value,
  label: value === "one_time" ? m.scheduleKindOneTime : m.scheduleKindRecurring,
}));
