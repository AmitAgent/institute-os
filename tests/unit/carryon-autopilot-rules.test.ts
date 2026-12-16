import { describe, expect, it } from "vitest";
import {
  cleanScript,
  isPaused,
  isoWeekOf,
  pickTopic,
  plannedFor,
  topicKey,
} from "@/modules/ai-carryon/autopilot-rules";

describe("AutoPilot weeks", () => {
  it("finds the ISO week in the institute's time zone", () => {
    expect(isoWeekOf(new Date("2026-12-16T10:00:00Z"), "Asia/Kolkata")).toEqual(
      {
        week: "2026-W51",
        localDate: "2026-12-16",
        weekday: 3,
      },
    );
    // Sunday 20:00 UTC is already Monday in India: the next week.
    expect(
      isoWeekOf(new Date("2026-12-20T20:00:00Z"), "Asia/Kolkata").week,
    ).toBe("2026-W52");
    expect(isoWeekOf(new Date("2026-12-20T20:00:00Z"), "UTC").week).toBe(
      "2026-W51",
    );
    // Years whose first days belong to the previous year's last week, and the other way round.
    expect(isoWeekOf(new Date("2027-01-01T12:00:00Z"), "UTC").week).toBe(
      "2026-W53",
    );
    expect(isoWeekOf(new Date("2024-12-30T12:00:00Z"), "UTC").week).toBe(
      "2025-W01",
    );
    expect(isoWeekOf(new Date("2026-01-01T12:00:00Z"), "UTC").week).toBe(
      "2026-W01",
    );
  });

  it("plans for the chosen day and time of that week", () => {
    // Wednesday 16 Dec 2026; Friday 17:00 in India = 11:30 UTC.
    expect(
      plannedFor(
        new Date("2026-12-16T10:00:00Z"),
        "Asia/Kolkata",
        5,
        "17:00",
      ).toISOString(),
    ).toBe("2026-12-18T11:30:00.000Z");
    // Monday of the same week, already past.
    expect(
      plannedFor(
        new Date("2026-12-16T10:00:00Z"),
        "Asia/Kolkata",
        1,
        "09:00",
      ).toISOString(),
    ).toBe("2026-12-14T03:30:00.000Z");
  });

  it("pauses only inside the pause dates", () => {
    expect(isPaused("2026-12-25", "2026-12-24", "2027-01-01")).toBe(true);
    expect(isPaused("2026-12-23", "2026-12-24", "2027-01-01")).toBe(false);
    expect(isPaused("2026-12-25", null, null)).toBe(false);
  });
});

describe("AutoPilot topics and scripts", () => {
  const answer = JSON.stringify({
    topics: [
      { title: "Why is the sky blue?", category: "science", format: "short" },
      { title: "Politics today", category: "current_affairs" },
      {
        title: "Pythagoras in <b>one</b> minute",
        category: "maths",
        format: "long_form",
      },
    ],
  });

  it("skips repeats and categories that were not chosen", () => {
    expect(
      pickTopic(answer, {
        categories: ["science", "maths"],
        format: "ai_selected",
        used: new Set([topicKey("why is the SKY blue")]),
      }),
    ).toEqual({
      title: "Pythagoras in b one /b minute",
      category: "maths",
      contentType: "long_form",
    });
    expect(
      pickTopic(answer, {
        categories: ["science"],
        format: "long_form",
        used: new Set(),
      }),
    ).toEqual({
      title: "Why is the sky blue?",
      category: "science",
      contentType: "long_form",
    });
    expect(
      pickTopic(answer, {
        categories: ["reasoning"],
        format: "short",
        used: new Set(),
      }),
    ).toBeNull();
    expect(
      pickTopic("not json", {
        categories: ["science"],
        format: "short",
        used: new Set(),
      }),
    ).toBeNull();
  });

  it("keeps a script only when it has substance", () => {
    expect(cleanScript("too short")).toBeNull();
    expect(cleanScript(`HOOK <script>\n${"line\n".repeat(30)}`)).toMatch(
      /^HOOK script/,
    );
  });
});
