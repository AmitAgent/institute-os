import { describe, expect, it } from "vitest";
import {
  batchSchema,
  slotSchema,
  slotsSchema,
  updateBatchSchema,
} from "@/modules/academics-coaching";

describe("coaching slot", () => {
  const slot = { weekday: 1, startsAt: "16:00", endsAt: "17:00" };
  it("accepts a valid slot", () =>
    expect(slotSchema.safeParse(slot).success).toBe(true));
  it("rejects an end before the start", () =>
    expect(slotSchema.safeParse({ ...slot, endsAt: "15:00" }).success).toBe(
      false,
    ));
  it("rejects weekday 8", () =>
    expect(slotSchema.safeParse({ ...slot, weekday: 8 }).success).toBe(false));
  it("rejects a malformed time", () =>
    expect(slotSchema.safeParse({ ...slot, startsAt: "4pm" }).success).toBe(
      false,
    ));
});

describe("coaching timetable", () => {
  const a = { weekday: 1, startsAt: "16:00", endsAt: "17:00" };
  it("allows back-to-back slots and the same time on different days", () => {
    expect(
      slotsSchema.safeParse([a, { ...a, startsAt: "17:00", endsAt: "18:00" }])
        .success,
    ).toBe(true);
    expect(slotsSchema.safeParse([a, { ...a, weekday: 2 }]).success).toBe(true);
  });
  it("rejects overlapping slots on one day", () =>
    expect(
      slotsSchema.safeParse([a, { ...a, startsAt: "16:30", endsAt: "17:30" }])
        .success,
    ).toBe(false));
  it("needs at least one slot and at most 21", () => {
    expect(slotsSchema.safeParse([]).success).toBe(false);
    const many = Array.from({ length: 22 }, (_, i) => ({
      weekday: (i % 7) + 1,
      startsAt: `${String(6 + Math.floor(i / 7) * 3).padStart(2, "0")}:00`,
      endsAt: `${String(7 + Math.floor(i / 7) * 3).padStart(2, "0")}:00`,
    }));
    expect(slotsSchema.safeParse(many).success).toBe(false);
  });
});

describe("batch input", () => {
  const base = {
    courseId: "5b6b2f1c-3b0e-4c47-9d1c-8a6f0a2d9e11",
    name: "Morning",
    slots: [{ weekday: 1, startsAt: "07:00", endsAt: "08:00" }],
  };
  it("accepts a batch with a capacity", () =>
    expect(batchSchema.safeParse({ ...base, capacity: 30 }).success).toBe(
      true,
    ));
  it("rejects a zero capacity and a blank name", () => {
    expect(batchSchema.safeParse({ ...base, capacity: 0 }).success).toBe(false);
    expect(batchSchema.safeParse({ ...base, name: "  " }).success).toBe(false);
  });
  it("update allows clearing the capacity with null", () =>
    expect(
      updateBatchSchema.safeParse({ name: "Morning", capacity: null }).success,
    ).toBe(true));
});
