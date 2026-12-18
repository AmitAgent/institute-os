import { shiftDay } from "@/modules/attendance";
import { formatPaise } from "@/modules/finance/money";
import { can } from "@/modules/identity-access/policy";
import {
  Refusal,
  type AssistantLink,
  type Cell,
  type ToolEnv,
} from "../answer";
import type { PeriodWord } from "../choice";
import {
  screenByKey,
  screenHref,
  screenName,
  type ScreenFilter,
} from "../screens";
import { fill } from "../text";

export const money = (paise: number) => formatPaise(paise);

export const monthStartOf = (day: string) => `${day.slice(0, 7)}-01`;
export const monthEndOf = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
export const mondayOf = (day: string) => {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay();
  return shiftDay(day, -((w + 6) % 7));
};

export type Range = { from: string; to: string; label: string };

/**
 * A period word as dates (never past today). `"previous"` is the period asked about before; giving a period also
 * remembers it for “और पिछले महीने?”.
 */
export function rangeOf(
  env: ToolEnv,
  period: string | undefined,
  fallback: PeriodWord = "this_month",
): Range {
  let p = period ?? fallback;
  if (p === "previous") {
    if (!env.slots.period)
      throw new Refusal(fill(env.t.askAgain, { what: env.t.slotNames.period }));
    p = env.slots.period;
  } else if (period) env.slots.period = period;
  const today = env.today;
  let from: string;
  let to: string;
  switch (p) {
    case "today":
      from = to = today;
      break;
    case "yesterday":
      from = to = shiftDay(today, -1);
      break;
    case "this_week":
      from = mondayOf(today);
      to = today;
      break;
    case "last_week":
      from = shiftDay(mondayOf(today), -7);
      to = shiftDay(mondayOf(today), -1);
      break;
    case "last_month": {
      const end = shiftDay(monthStartOf(today), -1);
      from = monthStartOf(end);
      to = end;
      break;
    }
    case "last_30_days":
      from = shiftDay(today, -29);
      to = today;
      break;
    case "this_year":
      from = `${today.slice(0, 4)}-01-01`;
      to = today;
      break;
    case "this_month":
      from = monthStartOf(today);
      to = today;
      break;
    default:
      if (/^\d{4}-\d{2}$/.test(p)) {
        from = `${p}-01`;
        to = monthEndOf(p);
      } else {
        from = to = p;
      }
  }
  if (from > today) throw new Refusal(env.t.futureDay);
  if (to > today) to = today;
  return { from, to, label: from === to ? from : `${from} – ${to}` };
}

/** One day: today, yesterday or a date; never the future. */
export function dayOf(env: ToolEnv, day: string | undefined): string {
  const d =
    !day || day === "today"
      ? env.today
      : day === "yesterday"
        ? shiftDay(env.today, -1)
        : day;
  if (d > env.today) throw new Refusal(env.t.futureDay);
  return d;
}

/** A link to a screen, only when the person may open it. */
export function screenLink(
  env: ToolEnv,
  key: string,
  ids: Partial<Record<string, string>> = {},
  filters: Partial<Record<ScreenFilter, string>> = {},
): AssistantLink | null {
  const screen = screenByKey(key);
  if (!screen || !can(env.context, screen.permission)) return null;
  const href = screenHref(screen, ids, filters);
  return href
    ? {
        href,
        label: fill(env.t.open, { screen: screenName(screen, env.language) }),
      }
    : null;
}

/** A phone cell: the number to tap only with `assistant.contacts`; otherwise a note that it is hidden. */
export function phoneCell(env: ToolEnv, phone: string | null): Cell {
  if (!phone) return "—";
  if (!can(env.context, "assistant.contacts")) return env.t.phoneHidden;
  return { text: phone, tel: phone.replace(/[^\d+]/g, "") };
}

export const pct = (value: number | string | null | undefined) =>
  value === null || value === undefined || value === "" ? "—" : `${value}%`;

export const dateOf = (d: Date | string | null) =>
  d === null ? "—" : typeof d === "string" ? d : d.toISOString().slice(0, 10);

export function links(...list: (AssistantLink | null)[]): AssistantLink[] {
  return list.filter((l): l is AssistantLink => l !== null);
}
