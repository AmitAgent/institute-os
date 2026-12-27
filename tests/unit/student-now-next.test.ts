import { describe, expect, it } from "vitest";
import {
  clockIn,
  homeworkDue,
  nowAndNext,
} from "@/modules/student-portal/now-next";

const period = (
  weekday: number,
  startsAt: string,
  endsAt: string,
  s = "EVS",
) => ({
  weekday,
  startsAt,
  endsAt,
  groupName: "A",
  subjectName: s,
  teacherName: "Usual",
  roomName: null,
});
// 2026-08-24 is a Monday.
const week = [
  period(1, "08:15", "08:55"),
  period(1, "08:55", "09:35", "Hindi"),
  period(3, "10:00", "10:40", "Art"),
];
const at = (time: string, day = "2026-08-24") =>
  nowAndNext(week, [], { day, time });

describe("the student's Now and Next (Phase 94)", () => {
  it("before, during and at the change of periods", () => {
    expect(at("07:00")).toMatchObject({
      now: [],
      next: { inDays: 0, periods: [week[0]] },
    });
    expect(at("08:15")).toMatchObject({
      now: [week[0]],
      next: { periods: [week[1]] },
    });
    expect(at("08:55").now).toEqual([week[1]]);
  });
  it("after the last period it is the next day with periods, across the weekend", () => {
    expect(at("08:56").next).toMatchObject({ inDays: 2, weekday: 3 });
    expect(at("12:00", "2026-08-26").next).toMatchObject({
      inDays: 5,
      weekday: 1,
    });
    expect(nowAndNext([], [], { day: "2026-08-24", time: "09:00" })).toEqual({
      now: [],
      next: null,
    });
  });
  it("a week with one period shows it again next week", () => {
    const only = [week[0]!];
    expect(
      nowAndNext(only, [], { day: "2026-08-24", time: "09:00" }).next,
    ).toMatchObject({ inDays: 7, weekday: 1 });
  });
  it("names the substitute on that day only", () => {
    const change = {
      day: "2026-08-24",
      weekday: 1,
      startsAt: "08:15",
      endsAt: "08:55",
      groupName: "A",
      subjectName: "EVS",
      substituteName: "Sub",
    };
    const teacher = (day: string) =>
      nowAndNext(week, [change], { day, time: "08:20" }).now[0]!.teacherName;
    expect(teacher("2026-08-24")).toBe("Sub");
    expect(teacher("2026-08-31")).toBe("Usual");
  });
  it("two groups at the same time are both shown", () => {
    const batch = { ...week[0]!, groupName: "B" };
    expect(
      nowAndNext([...week, batch], [], { day: "2026-08-24", time: "08:20" })
        .now,
    ).toHaveLength(2);
  });
  it("reads the clock in the institute's time zone", () => {
    expect(clockIn("Asia/Kolkata", new Date("2026-08-23T18:35:00Z"))).toEqual({
      day: "2026-08-24",
      time: "00:05",
    });
  });
  it("counts homework due today or later, not resources or past work", () => {
    const h = (dueOn: string | null, kind = "homework") => ({ kind, dueOn });
    expect(
      homeworkDue(
        [
          h("2026-08-26"),
          h("2026-08-24"),
          h("2026-08-23"),
          h(null),
          h("2026-08-30", "resource"),
        ],
        "2026-08-24",
      ),
    ).toEqual({ count: 2, nextOn: "2026-08-24" });
  });
});
