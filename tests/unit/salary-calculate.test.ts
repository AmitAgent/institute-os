import { describe, expect, it } from "vitest";
import {
  countDays,
  daysInMonth,
  lastDayOf,
  workOutSalary,
  type DayMark,
  type LeaveSpan,
} from "@/modules/salary/calculate";

const count = (
  marks: Partial<Record<string, DayMark["status"]>>,
  leave: LeaveSpan[] = [],
  more: { joinedOn?: string; leftOn?: string; today?: string } = {},
) =>
  countDays({
    month: "2026-08",
    today: "2026-08-31",
    joinedOn: null,
    leftOn: null,
    marks: Object.entries(marks).map(([day, status]) => ({
      day: `2026-08-${day}`,
      status: status!,
    })),
    leave,
    ...more,
  });
const leave = (from: string, to: string, paid: boolean, halfDay = false) => ({
  from,
  to,
  paid,
  halfDay,
});

describe("the days of a month", () => {
  it("knows how long each month is", () => {
    expect(
      ["2026-02", "2028-02", "2026-04", "2026-12"].map(daysInMonth),
    ).toEqual([28, 29, 30, 31]);
    expect(lastDayOf("2026-02")).toBe("2026-02-28");
  });

  it("absent and half days cost pay; present and unmarked days do not", () => {
    expect(
      count({ "03": "present", "04": "absent", "05": "half_day" }),
    ).toEqual({
      monthDays: 31,
      employedDays: 31,
      lostHalves: 3,
      paidLeaveHalves: 0,
      unmarkedDays: 28,
      leaveWithoutRequest: 0,
    });
  });

  it("paid leave costs nothing, unpaid leave does, marked or not", () => {
    const paid = [leave("2026-08-10", "2026-08-12", true)];
    const unpaid = [leave("2026-08-10", "2026-08-12", false)];
    for (const marks of [
      {},
      { "10": "leave" as const, "11": "leave" as const },
    ]) {
      expect(count(marks, paid)).toMatchObject({
        lostHalves: 0,
        paidLeaveHalves: 6,
      });
      expect(count(marks, unpaid)).toMatchObject({
        lostHalves: 6,
        paidLeaveHalves: 0,
      });
    }
  });

  it("half a day of leave with every mark", () => {
    const day = (mark: DayMark["status"] | null, paid: boolean) => {
      const x = count(mark ? { "10": mark } : {}, [
        leave("2026-08-10", "2026-08-10", paid, true),
      ]);
      return [x.lostHalves, x.paidLeaveHalves];
    };
    expect(day(null, true)).toEqual([0, 1]);
    expect(day("half_day", true)).toEqual([0, 1]);
    expect(day("absent", true)).toEqual([1, 1]);
    expect(day("present", true)).toEqual([0, 0]);
    expect(day(null, false)).toEqual([1, 0]);
    expect(day("half_day", false)).toEqual([1, 0]);
    expect(day("absent", false)).toEqual([2, 0]);
  });

  it("someone who came to work during leave loses nothing and uses no leave", () => {
    expect(
      count({ "10": "present" }, [leave("2026-08-10", "2026-08-10", false)]),
    ).toMatchObject({ lostHalves: 0, paidLeaveHalves: 0 });
  });

  it("a day marked as leave that nobody approved is unpaid and counted", () => {
    expect(count({ "10": "leave" })).toMatchObject({
      lostHalves: 2,
      leaveWithoutRequest: 1,
    });
  });

  it("leave across a month's end counts only the days inside the month", () => {
    const span = [leave("2026-07-30", "2026-08-02", false)];
    expect(count({}, span).lostHalves).toBe(4);
    const end = [leave("2026-08-31", "2026-09-03", false)];
    expect(count({}, end).lostHalves).toBe(2);
  });

  it("only the days between joining and leaving count", () => {
    expect(
      count({ "01": "absent", "31": "absent", "15": "absent" }, [], {
        joinedOn: "2026-08-11",
        leftOn: "2026-08-20",
      }),
    ).toMatchObject({ employedDays: 10, lostHalves: 2, unmarkedDays: 9 });
  });

  it("days still to come are not called unmarked", () => {
    expect(count({}, [], { today: "2026-08-05" }).unmarkedDays).toBe(5);
  });
});

describe("the amounts", () => {
  const work = (more: Partial<Parameters<typeof workOutSalary>[0]> = {}) =>
    workOutSalary({
      monthlyPaise: 29_000_00,
      allowancesPaise: 2_000_00,
      deductionsPaise: 1_000_00,
      days: { monthDays: 31, employedDays: 31, lostHalves: 0 },
      rule: "calendar",
      advances: [],
      last: false,
      ...more,
    });
  const days = (lostHalves: number, employedDays = 31) => ({
    monthDays: 31,
    employedDays,
    lostHalves,
  });

  it("a full month", () => {
    expect(work()).toMatchObject({ leavePaise: 0, netPaise: 30_000_00 });
  });

  it("one unpaid day costs a 31st, a 30th or a 26th", () => {
    const one = (rule: "calendar" | "30" | "26") =>
      work({ rule, days: days(2) }).leavePaise;
    expect(one("calendar")).toBe(1_000_00);
    expect(one("30")).toBe(1_033_33);
    expect(one("26")).toBe(1_192_31);
    expect(work({ days: days(1) }).leavePaise).toBe(500_00);
  });

  it("never takes more than was earned, whatever the rule", () => {
    for (const rule of ["calendar", "30", "26"] as const)
      expect(work({ rule, days: days(62) })).toMatchObject({
        leavePaise: 31_000_00,
        deductionsPaise: 0,
        netPaise: 0,
      });
  });

  it("joining within the month", () => {
    expect(work({ days: days(0, 10) })).toMatchObject({
      notEmployedPaise: 21_000_00,
      netPaise: 9_000_00,
    });
  });

  it("advances: the instalment, at most the balance, at most what is left, oldest first", () => {
    const a = (id: string, balancePaise: number, instalmentPaise: number) => ({
      id,
      balancePaise,
      instalmentPaise,
    });
    expect(
      work({
        advances: [a("a", 5_000_00, 2_000_00), a("b", 500_00, 1_000_00)],
      }),
    ).toMatchObject({
      advancePaise: 2_500_00,
      netPaise: 27_500_00,
      recoveries: [
        { advanceId: "a", amountPaise: 2_000_00 },
        { advanceId: "b", amountPaise: 500_00 },
      ],
    });
    expect(
      work({
        days: days(58),
        advances: [a("a", 5_000_00, 2_000_00), a("b", 500_00, 500_00)],
      }),
    ).toMatchObject({
      netPaise: 0,
      recoveries: [{ advanceId: "a", amountPaise: 1_000_00 }],
    });
    expect(
      work({ last: true, advances: [a("a", 5_000_00, 2_000_00)] }).advancePaise,
    ).toBe(5_000_00);
  });

  it("a last salary smaller than the advance pays nothing, never less than nothing", () => {
    expect(
      work({
        last: true,
        advances: [{ id: "a", balancePaise: 50_000_00, instalmentPaise: 1_00 }],
      }),
    ).toMatchObject({ advancePaise: 30_000_00, netPaise: 0 });
  });

  it("the parts always add up, in whole paise", () => {
    for (let lost = 0; lost <= 62; lost += 1)
      for (const rule of ["calendar", "30", "26"] as const) {
        const x = work({
          monthlyPaise: 17_333_37,
          allowancesPaise: 999_99,
          days: days(Math.min(lost, 46), 23),
          rule,
          advances: [{ id: "a", balancePaise: 7_77, instalmentPaise: 3_33 }],
        });
        expect(
          Object.values(x)
            .flat()
            .every((v) => typeof v === "object" || Number.isInteger(v)),
        ).toBe(true);
        expect(x.netPaise).toBe(
          x.monthlyPaise +
            x.allowancesPaise -
            x.notEmployedPaise -
            x.leavePaise -
            x.deductionsPaise -
            x.advancePaise,
        );
        expect(x.netPaise).toBeGreaterThanOrEqual(0);
      }
  });
});
