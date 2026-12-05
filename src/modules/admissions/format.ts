import { messages } from "@/lib/messages";
import type { EnquiryStatus } from "@/lib/db/schema/admissions";

const m = messages.admissions;

/** A date and time in the institute's own time zone. A bad zone falls back to UTC rather than failing the page. */
export function formatReceived(date: Date, timeZone: string): string {
  const options: Intl.DateTimeFormatOptions = {
    dateStyle: "medium",
    timeStyle: "short",
  };
  try {
    return new Intl.DateTimeFormat("en-IN", { ...options, timeZone }).format(
      date,
    );
  } catch {
    return new Intl.DateTimeFormat("en-IN", {
      ...options,
      timeZone: "UTC",
    }).format(date);
  }
}

export const STATUS_LABELS: Record<EnquiryStatus, string> = {
  new: m.statusNew,
  contacted: m.statusContacted,
  closed: m.statusClosed,
  spam: m.statusSpam,
};

/** The page number from a query string: a whole number from 1 up, otherwise 1. */
export function parsePage(value: string | undefined): number {
  if (!value || !/^[0-9]{1,5}$/.test(value)) return 1;
  const page = Number(value);
  return page >= 1 ? page : 1;
}
