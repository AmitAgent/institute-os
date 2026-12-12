import { describe, expect, it } from "vitest";
import {
  clash,
  findConflicts,
  minutes,
  type SlotForCheck,
} from "@/modules/timetable/conflicts";

const slot = (over: Partial<SlotForCheck> & { id: string }): SlotForCheck => ({
  weekday: 1,
  startsAt: "09:00",
  endsAt: "09:40",
  staffId: null,
  classroomId: null,
  groupKey: `section:${over.id}`,
  ...over,
});

describe("timetable conflicts (24A.1)", () => {
  it("reads times strictly", () => {
    expect(minutes("08:05")).toBe(485);
    expect(minutes("23:59:00")).toBe(1439);
    expect(() => minutes("24:00")).toThrow();
    expect(() => minutes("9:00")).toThrow();
  });

  it("finds a teacher double booked, whatever the branch or group", () => {
    const a = slot({ id: "a", staffId: "t1" });
    const b = slot({
      id: "b",
      staffId: "t1",
      startsAt: "09:20",
      endsAt: "10:00",
    });
    expect(clash(a, b)).toEqual(["teacher"]);
  });

  it("treats back-to-back slots as no clash, identical starts as a clash", () => {
    const a = slot({ id: "a", staffId: "t1", classroomId: "r1" });
    const next = slot({
      id: "b",
      staffId: "t1",
      classroomId: "r1",
      startsAt: "09:40",
      endsAt: "10:20",
    });
    expect(clash(a, next)).toEqual([]);
    const same = slot({ id: "c", staffId: "t1", classroomId: "r1" });
    expect(clash(a, same)).toEqual(["teacher", "classroom"]);
    const inside = slot({
      id: "d",
      classroomId: "r1",
      startsAt: "09:10",
      endsAt: "09:20",
    });
    expect(clash(a, inside)).toEqual(["classroom"]);
  });

  it("finds a class or batch in two places, and ignores other days", () => {
    const a = slot({ id: "a", groupKey: "section:5A" });
    const b = slot({ id: "b", groupKey: "section:5A", staffId: "t2" });
    expect(clash(a, b)).toEqual(["group"]);
    expect(clash(a, { ...b, weekday: 2 })).toEqual([]);
    // Nothing shared: no clash even at the same time.
    expect(clash(slot({ id: "x" }), slot({ id: "y" }))).toEqual([]);
  });

  it("reports each pair once, against published slots too", () => {
    const draft = [
      slot({ id: "d1", staffId: "t1" }),
      slot({ id: "d2", staffId: "t1" }),
    ];
    const published = [
      slot({ id: "p1", staffId: "t1", startsAt: "09:30", endsAt: "10:10" }),
    ];
    expect(findConflicts(draft, published)).toEqual([
      { a: "d1", b: "d2", reasons: ["teacher"] },
      { a: "d1", b: "p1", reasons: ["teacher"] },
      { a: "d2", b: "p1", reasons: ["teacher"] },
    ]);
    expect(findConflicts([], published)).toEqual([]);
  });
});
