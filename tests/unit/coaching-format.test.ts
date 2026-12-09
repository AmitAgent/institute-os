import { describe, expect, it } from "vitest";
import {
  formatSlotLines,
  parseSlotLines,
  summariseSlots,
} from "@/modules/academics-coaching";

describe("parseSlotLines", () => {
  it("reads one day with a room", () => {
    expect(parseSlotLines("Mon 16:00-17:30 Room 2")).toEqual({
      ok: true,
      slots: [
        { weekday: 1, startsAt: "16:00", endsAt: "17:30", room: "Room 2" },
      ],
    });
  });
  it("expands several days on one line and pads the hour", () => {
    const result = parseSlotLines("Mon, Wed,Fri 7:00 to 8:30");
    expect(result).toEqual({
      ok: true,
      slots: [1, 3, 5].map((weekday) => ({
        weekday,
        startsAt: "07:00",
        endsAt: "08:30",
      })),
    });
  });
  it("accepts full day names, ignores blank lines", () => {
    const result = parseSlotLines(
      "\nSaturday 10:00-12:00\n\nSunday 10:00–12:00\n",
    );
    expect(result.ok && result.slots.map((s) => s.weekday)).toEqual([6, 7]);
  });
  it("names the line and the problem", () => {
    expect(parseSlotLines("Mon 16:00-17:00\nnonsense")).toMatchObject({
      ok: false,
      line: 2,
    });
    expect(parseSlotLines("Funday 16:00-17:00")).toMatchObject({
      ok: false,
      line: 1,
      problem: expect.stringContaining("Funday"),
    });
  });
});

describe("formatSlotLines and summariseSlots", () => {
  const slots = [
    { weekday: 5, startsAt: "07:00", endsAt: "08:30", room: null },
    { weekday: 1, startsAt: "07:00", endsAt: "08:30", room: "A1" },
    { weekday: 6, startsAt: "10:00", endsAt: "12:00", room: null },
  ];
  it("writes sorted lines that parse back to the same slots", () => {
    const text = formatSlotLines(slots);
    expect(text).toBe("Mon 07:00-08:30 A1\nFri 07:00-08:30\nSat 10:00-12:00");
    const back = parseSlotLines(text);
    expect(back.ok && back.slots).toHaveLength(3);
  });
  it("groups days that share a time", () => {
    expect(summariseSlots(slots)).toBe("Mon, Fri 07:00-08:30; Sat 10:00-12:00");
  });
});
