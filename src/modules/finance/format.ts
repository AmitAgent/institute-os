import { SCHEDULE_KINDS, type ScheduleKind } from "@/lib/db/schema/finance";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";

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
        : fill(m.scheduleEveryMonths, { n: intervalMonths ?? "" });
  return dueDay
    ? `${base} · ${m.dueOnDay.replace("{day}", String(dueDay))}`
    : base;
}

/** Choices for the schedule field. Built on the server and passed down. */
export const scheduleKindOptions = SCHEDULE_KINDS.map((value) => ({
  value,
  label: value === "one_time" ? m.scheduleKindOneTime : m.scheduleKindRecurring,
}));

/** "2026-27 · Class 5", "JEE Foundation", or "Everyone in this program" when the structure is not narrowed. */
export function describeAppliesTo(row: {
  academicYearName: string | null;
  className: string | null;
  courseName: string | null;
}): string {
  const parts = [row.academicYearName, row.className ?? row.courseName].filter(
    (part): part is string => Boolean(part),
  );
  return parts.length ? parts.join(" · ") : m.everyone;
}

/** "2026-05" → "May 2026". Pure calendar text, no time zone involved. */
export function formatPeriod(period: string): string {
  const [year, month] = period.split("-").map(Number);
  if (!year || !month) return period;
  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

/** "2026-05-10" → "10 May 2026". */
export function formatDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !month || !date) return day;
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, date)));
}

const STATUS_LABELS = {
  unpaid: m.statusUnpaid,
  partly_paid: m.statusPartlyPaid,
  paid: m.statusPaid,
  cancelled: m.statusCancelled,
} as const;

export function invoiceStatusLabel(status: keyof typeof STATUS_LABELS): string {
  return STATUS_LABELS[status];
}

export const invoiceStatusOptions = (
  Object.keys(STATUS_LABELS) as (keyof typeof STATUS_LABELS)[]
).map((value) => ({ value, label: STATUS_LABELS[value] }));

const METHOD_LABELS = {
  cash: m.methodCash,
  upi: m.methodUpi,
  bank_transfer: m.methodBankTransfer,
  online: m.methodOnline,
} as const;

export function paymentMethodLabel(method: keyof typeof METHOD_LABELS): string {
  return METHOD_LABELS[method];
}

/** What staff may choose when recording money; `online` comes only from the gateway (Phase 49). */
export const paymentMethodOptions = (
  ["cash", "upi", "bank_transfer"] as const
).map((value) => ({ value, label: METHOD_LABELS[value] }));
