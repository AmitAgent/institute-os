import { describe, expect, it } from "vitest";
import { slotSchema } from "@/modules/academics-coaching";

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
});
