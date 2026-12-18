import { describe, expect, it } from "vitest";
import {
  formatMeetingDay,
  minutesOf,
  onGrid,
  shortTime,
  slotTimes,
} from "@/modules/meetings/slots";

describe("meeting slot grid (51)", () => {
  it("lists every slot that fits inside the hours", () => {
    expect(slotTimes("16:00", "17:00", 10)).toEqual([
      "16:00",
      "16:10",
      "16:20",
      "16:30",
      "16:40",
      "16:50",
    ]);
    expect(slotTimes("16:00:00", "16:25:00", 10)).toEqual(["16:00", "16:10"]);
    expect(slotTimes("16:00", "16:05", 10)).toEqual([]);
    expect(slotTimes("17:00", "16:00", 10)).toEqual([]);
    expect(slotTimes("23:40", "23:59", 15)).toEqual(["23:40"]);
  });

  it("accepts only times on the grid", () => {
    expect(onGrid("09:00", "10:00", 20, "09:40")).toBe(true);
    expect(onGrid("09:00", "10:00", 20, "09:40:00")).toBe(true);
    expect(onGrid("09:00", "10:00", 20, "09:10")).toBe(false);
    expect(onGrid("09:00", "10:00", 20, "10:00")).toBe(false);
    expect(onGrid("09:00", "10:00", 20, "08:40")).toBe(false);
    expect(onGrid("09:00", "10:00", 20, "nine")).toBe(false);
  });

  it("reads and writes clock times strictly", () => {
    expect(minutesOf("09:05")).toBe(545);
    expect(minutesOf("24:00")).toBeNull();
    expect(minutesOf("9:05")).toBeNull();
    expect(minutesOf("09:05:30")).toBeNull();
    expect(shortTime("16:30:00")).toBe("16:30");
  });

  it("formats a meeting day as a calendar day", () => {
    const shown = formatMeetingDay("2026-12-21");
    expect(shown).toMatch(/^Mon, 21 Dec,? 2026$/);
    expect(formatMeetingDay("not a day")).toBe("not a day");
  });
});
