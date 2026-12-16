import { describe, expect, it } from "vitest";
import {
  dateToZonedInput,
  zonedInputToDate,
} from "@/modules/ai-carryon/zoned-time";

describe("institute-time inputs", () => {
  it("reads 7 PM in India as 13:30 UTC and back", () => {
    const d = zonedInputToDate("2026-12-16T19:00", "Asia/Kolkata")!;
    expect(d.toISOString()).toBe("2026-12-16T13:30:00.000Z");
    expect(dateToZonedInput(d, "Asia/Kolkata")).toBe("2026-12-16T19:00");
  });
  it("handles daylight saving and refuses times that do not exist or are malformed", () => {
    expect(
      zonedInputToDate("2026-07-01T09:00", "Europe/London")!.toISOString(),
    ).toBe("2026-07-01T08:00:00.000Z");
    expect(zonedInputToDate("2026-03-29T01:30", "Europe/London")).toBeNull();
    expect(zonedInputToDate("2026-02-30T10:00", "Asia/Kolkata")).toBeNull();
    expect(zonedInputToDate("tomorrow", "Asia/Kolkata")).toBeNull();
  });
});
