import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { chooseStep, guidanceRequest } from "@/modules/education/support";

vi.mock("server-only", () => ({}));

/** Phase 71 (ADR-0076): which step for which evidence, what the model sees, and no high-stakes write path. */
describe("support suggestions: rules", () => {
  const steps = [
    { kind: "check_prerequisite" as const, id: "a" },
    { kind: "worked_example" as const, id: "b" },
    { kind: "similar_less_support" as const, id: "c" },
    { kind: "unfamiliar_application" as const, id: "d" },
  ];

  it("supports when help is needed, challenges when understood, says nothing without enough evidence", () => {
    expect(chooseStep("not_enough", steps)).toBeNull();
    expect(chooseStep("may_need_help", steps)).toEqual({
      step: steps[0],
      direction: "support",
    });
    expect(chooseStep("mixed", steps)).toEqual({
      step: steps[2],
      direction: "support",
    });
    expect(chooseStep("understood", steps)).toEqual({
      step: steps[3],
      direction: "challenge",
    });
    // No challenge step in the path: nothing, rather than an easier step for a child who understood.
    expect(chooseStep("understood", steps.slice(0, 3))).toBeNull();
  });

  it("the model request holds the concept only", () => {
    const request = guidanceRequest({
      conceptTitle: "Equivalent fractions",
      conceptDescription: "",
      subjectName: "Mathematics",
      objectives: ["Explain why 1/2 = 2/4"],
      steps: ["check_prerequisite", "worked_example"],
    });
    const text = `${request.system}\n${request.prompt}`;
    expect(text).toContain("Equivalent fractions");
    expect(text).not.toMatch(/student|enrollment|not yet|understood|partly/i);
  });

  it("support code never writes marks, results, promotion, placement or discipline", () => {
    const source = readFileSync("src/modules/education/support.ts", "utf8");
    const written = [
      ...source.matchAll(/\.(?:insert|update|delete)\((\w+)\)/g),
    ].map((m) => m[1]);
    expect(new Set(written)).toEqual(new Set(["sp", "st", "sg"]));
    expect(source).not.toMatch(
      /schema\.(exam|mark|result|reportCard|enrollmentPlacement|promotion|complaint|disciplin)/i,
    );
    expect(source).not.toMatch(
      /(insert into|update|delete from|from)\s+(exam|mark|result|report_card|enrollment_placement|promotion|complaint)/i,
    );
    // Nor do the pages that use it.
    const pages = readdirSync("src/app/(admin)/admin/support-paths", {
      recursive: true,
    })
      .filter((f) => String(f).endsWith(".ts") || String(f).endsWith(".tsx"))
      .map((f) =>
        readFileSync(
          `src/app/(admin)/admin/support-paths/${String(f)}`,
          "utf8",
        ),
      )
      .join("\n");
    expect(pages).not.toMatch(
      /@\/modules\/(examinations|results|academics-school)/,
    );
  });
});
