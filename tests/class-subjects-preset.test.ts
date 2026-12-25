import { describe, expect, it } from "vitest";
import { readPresetFiles } from "@/modules/tenancy/presets";

describe("Haryana Nursery to Class 10 preset", () => {
  const preset = readPresetFiles("config/institute-presets").find(
    (p) => p.key === "haryana-board-nursery-10",
  )!;
  const school = preset.programs[0]!;

  it("has 13 classes, each with its own subjects", () => {
    expect(school.classes.slice(0, 3)).toEqual(["Nursery", "LKG", "UKG"]);
    expect(school.classes).toHaveLength(13);
    expect(Object.keys(school.classSubjects ?? {})).toEqual(school.classes);
    expect(school.classSubjects?.["Nursery"]).not.toContain("Sanskrit");
  });
});
