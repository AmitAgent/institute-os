import { describe, expect, it } from "vitest";
import { messages } from "@/lib/messages";
import { compareClassNames, fill } from "@/lib/text";

describe("fill", () => {
  it("puts values in and chooses the word for the number", () => {
    const text = "{name}: {count} {count|lesson|lessons}";
    expect(fill(text, { name: "Asha", count: 1 })).toBe("Asha: 1 lesson");
    expect(fill(text, { name: "Asha", count: "1" })).toBe("Asha: 1 lesson");
    expect(fill(text, { name: "Asha", count: 0 })).toBe("Asha: 0 lessons");
    expect(fill(text, { name: "Asha", count: 12 })).toBe("Asha: 12 lessons");
    expect(fill("{gone}!", {})).toBe("!");
  });
  it("a value is never read as a message", () => {
    expect(fill("{note}", { note: "{count|a|b} {name}", name: "x" })).toBe(
      "{count|a|b} {name}",
    );
  });
  it("reads well for one and for many", () => {
    const row = (objectives: number, prerequisites: number) =>
      fill(messages.concepts.row, { objectives, prerequisites });
    expect(row(1, 1)).toBe("1 objective · 1 prerequisite");
    expect(row(2, 0)).toBe("2 objectives · 0 prerequisites");
  });
  it("no message still says “(s)”, or a count with a fixed plural", () => {
    const bad: string[] = [];
    const walk = (value: unknown, path: string) => {
      if (typeof value === "string") {
        if (
          /\w\(s\)/.test(value) ||
          /\{(count|n|days|months)\} (?!is|was|has|minutes)[a-z]+s\b/.test(
            value,
          )
        )
          bad.push(`${path}: ${value}`);
      } else if (value && typeof value === "object")
        for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`);
    };
    walk(messages, "messages");
    expect(bad).toEqual([]);
  });
});

describe("compareClassNames", () => {
  const word = "Class";
  it("sorts by number, with nursery and kindergarten first", () => {
    const names = [
      `${word} 10 A`,
      "UKG A",
      `${word} 2 B`,
      "Nursery",
      `${word} 1 A`,
      `${word} 2 A`,
      "LKG A",
      "Morning – Batch 10",
      "Morning – Batch 9",
    ];
    expect(names.sort(compareClassNames)).toEqual([
      "Nursery",
      "LKG A",
      "UKG A",
      `${word} 1 A`,
      `${word} 2 A`,
      `${word} 2 B`,
      `${word} 10 A`,
      "Morning – Batch 9",
      "Morning – Batch 10",
    ]);
  });
  it("reads roman numerals after the word class", () => {
    expect(
      ["Class X A", "Class IX B", "Class V A", "Class IX A"].sort(
        compareClassNames,
      ),
    ).toEqual(["Class V A", "Class IX A", "Class IX B", "Class X A"]);
  });
});
