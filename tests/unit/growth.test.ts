import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findPersonalData } from "@/modules/growth/sharing-rules";
import { presetFileSchema, readPresetFiles } from "@/modules/tenancy/presets";

/** Phase 66 (ADR-0071): what never leaves an institute in shared material, and what a preset may set up. */
describe("personal data in shared material", () => {
  const known = {
    names: ["Aarav Kumarswamy", "Sunita Devi", "Ram"],
    admissionNumbers: ["ADM-2026-0042", "7"],
  };

  it("finds full names in any case and spacing, emails, long numbers and admission numbers", () => {
    expect(findPersonalData("Well done, AARAV  kumarswamy!", known)).toEqual([
      "name",
    ]);
    expect(findPersonalData("Dear Sunita-Devi,", known)).toEqual(["name"]);
    expect(findPersonalData("Write to me at a.b@school.in", known)).toEqual([
      "email",
    ]);
    expect(findPersonalData("Call +91 98765 43210", known)).toEqual(["phone"]);
    expect(findPersonalData("Call 98765-43210", known)).toEqual(["phone"]);
    expect(findPersonalData("Roll adm-2026-0042 only", known)).toEqual([
      "admission_number",
    ]);
  });

  it("leaves ordinary teaching material alone", () => {
    for (const text of [
      "Add 1/2 and 1/4. Shade the parts.",
      "Ram has 5 mangoes and gives 2 away.",
      "Write 1,000,000 in words.",
      "Aarav and Kumar went to the market.",
      "Chapter 7, pages 40-44.",
    ])
      expect(findPersonalData(text, known)).toEqual([]);
  });
});

describe("institute presets", () => {
  it("the shipped presets are valid and never switch on AI, messages, sharing or the impact pilot", () => {
    const presets = readPresetFiles("config/institute-presets");
    expect(presets.length).toBeGreaterThanOrEqual(4);
    for (const p of presets)
      for (const f of p.features)
        expect(f).toMatch(
          /^education\.(lessons|concepts|activities|practice|insights|interventions)$/,
        );
  });

  it("refuses a switch without the one it needs, a coaching program with classes, and unknown fields", () => {
    const base = JSON.parse(
      readFileSync("config/institute-presets/cbse-school.json", "utf8"),
    );
    expect(presetFileSchema.safeParse(base).success).toBe(true);
    expect(
      presetFileSchema.safeParse({ ...base, features: ["education.concepts"] })
        .success,
    ).toBe(false);
    expect(
      presetFileSchema.safeParse({
        ...base,
        programs: [
          {
            code: "coaching",
            name: "Coaching",
            academicModel: "coaching",
            classes: ["Class 11"],
            sections: [],
            subjects: ["Physics"],
          },
        ],
      }).success,
    ).toBe(false);
    expect(presetFileSchema.safeParse({ ...base, script: "x" }).success).toBe(
      false,
    );
    expect(
      presetFileSchema.safeParse({
        ...base,
        defaultLanguage: "hi",
        languages: ["en"],
      }).success,
    ).toBe(false);
  });
});
