import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import {
  interestForDay,
  reflectionPromptsFor,
} from "@/modules/education/experience-family";

vi.mock("server-only", () => ({}));

/** Phase 72 (ADR-0077): nothing that pressures, ranks or grades a child's reflection. */
/**
 * Exam ranks from Phase 40 are the only exception: an owner's setting, off by default, shown to parents only, never in
 * learning, practice or the student portal (ADR-0077 records this). Nothing else may be added.
 */
const EXAM_RANKS = [
  "result_settings.show_ranks",
  "result_publication_students.rank",
];
const tables = Object.values(schema as Record<string, unknown>).filter(
  (v): v is PgTable => v instanceof PgTable,
);

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : [p];
  });

/** Source without comments: what could reach a person. */
const code = (path: string) =>
  readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

describe("Phase 72: no pressure in the data", () => {
  it("no table has a streak, points, badge, rank or leaderboard column", () => {
    expect(tables.length).toBeGreaterThan(100);
    const bad = tables.flatMap((t) => {
      const c = getTableConfig(t);
      return c.columns
        .map((col) => `${c.name}.${col.name}`)
        .filter((n) => !EXAM_RANKS.includes(n))
        .filter((n) =>
          /streak|points|badge|\brank|_rank|leaderboard|\bxp\b|coins|level_up/i.test(
            n,
          ),
        );
    });
    expect(bad).toEqual([]);
  });

  it("a reflection has nowhere to put a grade", () => {
    const c = getTableConfig(schema.studentReflections);
    expect(c.columns.map((x) => x.name).sort()).toEqual(
      [
        "activity_id",
        "answers",
        "attempt_id",
        "created_at",
        "enrollment_id",
        "id",
        "student_id",
        "tenant_id",
      ].sort(),
    );
  });

  it("every activity has an offline route, with a default", () => {
    const col = getTableConfig(schema.learningActivities).columns.find(
      (x) => x.name === "offline_alternative",
    )!;
    expect(col.notNull).toBe(true);
    expect(col.hasDefault).toBe(true);
  });

  it("the student portal never shows a rank", () => {
    for (const p of [
      ...files("src/modules/student-portal"),
      ...files("src/app/(student)"),
    ])
      expect(code(p), p).not.toMatch(/\brank/i);
  });

  it("no notification says streak, you missed, points, badge or rank", () => {
    const sources = [
      ...files("src/modules/notifications"),
      ...files("src/integrations/whatsapp"),
      ...files("src/integrations/email"),
    ].filter((p) => p.endsWith(".ts"));
    expect(sources.length).toBeGreaterThan(5);
    for (const p of sources)
      expect(code(p), p).not.toMatch(
        /streak|you missed|leaderboard|\branks?\b|\bpoints\b|badge|fell behind/i,
      );
  });
});

describe("Phase 72: interests and reflection prompts", () => {
  it("rotates interests so the same theme does not come two days running", () => {
    const list = ["cricket", "cooking", "drawing"];
    const days = ["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23"].map(
      (d) => interestForDay(list, d),
    );
    for (let i = 1; i < days.length; i++) expect(days[i]).not.toBe(days[i - 1]);
    expect(new Set(days.slice(0, 3)).size).toBe(3);
    expect(interestForDay([], "2026-12-23")).toBeNull();
    expect(interestForDay(["kites"], "2026-12-23")).toBe("kites");
  });

  it("gives younger children fewer, simpler prompts", () => {
    expect(reflectionPromptsFor(6)).toEqual(["easy", "tricky"]);
    expect(reflectionPromptsFor(10)).toEqual(["easy", "tricky", "next"]);
    expect(reflectionPromptsFor(null)).toEqual(["easy", "tricky", "next"]);
  });
});
