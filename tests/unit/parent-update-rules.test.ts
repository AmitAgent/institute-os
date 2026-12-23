import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  checkWording,
  parentUpdateText,
  withinCap,
} from "@/modules/education/parent-update-rules";

describe("parent update rules (Phase 73, ADR-0078)", () => {
  it("refuses comparisons, labels and machine guesses presented as fact", () => {
    expect(checkWording("She ranked 3rd in the test.")).toContain("comparison");
    expect(checkWording("Better than the others this week")).toContain(
      "comparison",
    );
    expect(checkWording("Above the class average")).toContain("comparison");
    expect(checkWording("वह बाकी बच्चों से पीछे है")).toContain("comparison");
    expect(checkWording("He is a slow learner")).toContain("label");
    expect(checkWording("The AI thinks she has not understood")).toContain(
      "machine_as_fact",
    );
    expect(
      checkWording(
        "Aarav explained equal fractions to me using paper strips, without help.",
        "Ask him to fold a roti into halves and quarters.",
      ),
    ).toEqual([]);
  });

  it("the frequency cap allows one per window", () => {
    const now = new Date("2026-12-20T10:00:00Z");
    expect(withinCap(null, 14, now)).toBe(true);
    expect(withinCap(new Date("2026-12-10T10:00:00Z"), 14, now)).toBe(false);
    expect(withinCap(new Date("2026-12-06T10:00:00Z"), 14, now)).toBe(true);
  });

  it("the message keeps the teacher's words and adds no marks or ranks", () => {
    const { text } = parentUpdateText({
      type: "milestone",
      language: "en",
      child: "Aarav",
      body: "Aarav can now add fractions with the same denominator.",
      howToHelp: "Cook with him and talk about half and quarter cups.",
      institute: "Alpha",
    });
    expect(text).toContain("Something Aarav can now do:");
    expect(text).toContain(
      "Aarav can now add fractions with the same denominator.",
    );
    expect(text).toContain("How you can help at home:");
    expect(text).not.toMatch(/मदद/);
    expect(text).not.toMatch(/rank|average|marks/i);
    const both = parentUpdateText({
      type: "progress",
      language: "both",
      child: "Aarav",
      body: "x",
      howToHelp: "",
      institute: "Alpha",
    }).text;
    expect(both).toMatch(/पढ़ाई/);
    expect(both).toMatch(/learning/);
  });

  it("the schema has no score, rank or comparison column", () => {
    const source = readFileSync("src/lib/db/schema/parent-updates.ts", "utf8");
    expect(source).not.toMatch(/"(score|rank|percentile|average)[a-z_]*"/);
  });
});
