import type { SalaryDayRule } from "@/lib/db/schema/salary";
import type { StaffAttendanceStatus } from "@/lib/db/schema/staff";
import { addPaise } from "@/modules/finance/money";

/**
 * How a month's salary is worked out (ADR-0109). Pure: days are institute days (`YYYY-MM-DD`), amounts integer paise.
 *
 * 1. Earnings: monthly amount and allowances. Someone who joined or left within the month earns the share of the
 *    calendar days they were employed.
 * 2. Leave without pay: earnings of a full month divided by the owner's rule, for each day; never more than earned.
 * 3. Fixed deductions, then advances, each only as far as there is money left. A salary is never below zero.
 */
export type DayMark = {
  day: string;
  status: StaffAttendanceStatus;
};
export type LeaveSpan = {
  from: string;
  to: string;
  halfDay: boolean;
  paid: boolean;
};
export type MonthDays = {
  monthDays: number;
  employedDays: number;
  lostHalves: number;
  paidLeaveHalves: number;
  /** Days up to today with neither a mark nor leave: they count as worked. */
  unmarkedDays: number;
  /** Days marked as leave without approved leave: they count as unpaid. */
  leaveWithoutRequest: number;
};

export const daysInMonth = (month: string): number =>
  new Date(
    Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0),
  ).getUTCDate();
export const lastDayOf = (month: string): string =>
  `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;

export function countDays(input: {
  month: string;
  today: string;
  joinedOn: string | null;
  leftOn: string | null;
  marks: DayMark[];
  leave: LeaveSpan[];
}): MonthDays {
  const { month, today, joinedOn, leftOn } = input;
  const marks = new Map(input.marks.map((x) => [x.day, x.status]));
  const out: MonthDays = {
    monthDays: daysInMonth(month),
    employedDays: 0,
    lostHalves: 0,
    paidLeaveHalves: 0,
    unmarkedDays: 0,
    leaveWithoutRequest: 0,
  };
  for (let n = 1; n <= out.monthDays; n++) {
    const day = `${month}-${String(n).padStart(2, "0")}`;
    if ((joinedOn && day < joinedOn) || (leftOn && day > leftOn)) continue;
    out.employedDays += 1;
    const leave = input.leave.find((x) => x.from <= day && x.to >= day);
    const halves = leave ? (leave.halfDay ? 1 : 2) : 0;
    const paid = leave?.paid ? halves : 0;
    const unpaid = halves - paid;
    const mark = marks.get(day);
    let lost = 0;
    let usedPaid = paid;
    if (mark === "present") usedPaid = 0;
    else if (mark === "absent") lost = 2 - paid;
    else if (mark === "half_day") {
      usedPaid = Math.min(1, paid);
      lost = 1 - usedPaid;
    } else if (leave) lost = unpaid;
    else if (mark === "leave") {
      lost = 2;
      out.leaveWithoutRequest += 1;
    } else if (day <= today) out.unmarkedDays += 1;
    out.lostHalves += lost;
    out.paidLeaveHalves += usedPaid;
  }
  return out;
}

export type AdvanceDue = {
  id: string;
  balancePaise: number;
  instalmentPaise: number;
};
export type SalaryAmounts = {
  monthlyPaise: number;
  allowancesPaise: number;
  notEmployedPaise: number;
  leavePaise: number;
  deductionsPaise: number;
  advancePaise: number;
  netPaise: number;
  recoveries: { advanceId: string; amountPaise: number }[];
};

export function workOutSalary(input: {
  monthlyPaise: number;
  allowancesPaise: number;
  deductionsPaise: number;
  days: Pick<MonthDays, "monthDays" | "employedDays" | "lostHalves">;
  rule: SalaryDayRule;
  /** Oldest first. */
  advances: AdvanceDue[];
  /** The last salary takes back the whole advance, as far as the money goes. */
  last: boolean;
}): SalaryAmounts {
  const { monthlyPaise, allowancesPaise, days, rule } = input;
  const full = addPaise(monthlyPaise, allowancesPaise);
  const notEmployedPaise = Math.round(
    (full * (days.monthDays - days.employedDays)) / days.monthDays,
  );
  const earned = addPaise(full, -notEmployedPaise);
  const divisor = rule === "calendar" ? days.monthDays : Number(rule);
  const leavePaise = Math.min(
    earned,
    Math.round((full * days.lostHalves) / (2 * divisor)),
  );
  let left = addPaise(earned, -leavePaise);
  const deductionsPaise = Math.min(left, input.deductionsPaise);
  left = addPaise(left, -deductionsPaise);
  const recoveries = [];
  for (const advance of input.advances) {
    const amountPaise = Math.min(
      left,
      advance.balancePaise,
      input.last ? advance.balancePaise : advance.instalmentPaise,
    );
    if (amountPaise <= 0) continue;
    recoveries.push({ advanceId: advance.id, amountPaise });
    left = addPaise(left, -amountPaise);
  }
  return {
    monthlyPaise,
    allowancesPaise,
    notEmployedPaise,
    leavePaise,
    deductionsPaise,
    advancePaise: addPaise(...recoveries.map((r) => r.amountPaise)),
    netPaise: left,
    recoveries,
  };
}
