import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { InstitutePresetConfig } from "@/lib/db/schema/growth";
import type { FeatureFlagKey } from "@/lib/db/schema/operations";
import { FEATURE_REQUIRES } from "@/modules/operations/feature-flags";

/**
 * Institute presets (Phase 66, ADR-0071): board, languages, programs, classes, sections, subjects and the education
 * switches a new institute starts with. Kept in the `institute_presets` table, loaded from
 * `config/institute-presets/*.json`; creating an institute reads only the table.
 */

/** Switches a preset may turn on. AI, messages to families, sharing and the impact pilot stay the owner's decision. */
export const PRESET_FEATURES = [
  "education.lessons",
  "education.concepts",
  "education.activities",
  "education.practice",
  "education.insights",
  "education.interventions",
] as const satisfies readonly FeatureFlagKey[];

const name = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !/[<>]/.test(v), "No angle brackets.");

const programSchema = z
  .object({
    code: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      .max(32),
    name: name(80),
    academicModel: z.enum(["school", "coaching"]),
    classes: z.array(name(40)).max(15),
    sections: z.array(name(20)).max(10),
    subjects: z.array(name(60)).min(1).max(20),
    classSubjects: z.record(name(40), z.array(name(60)).min(1)).optional(),
  })
  .superRefine((p, ctx) => {
    if (
      p.academicModel === "school" &&
      (!p.classes.length || !p.sections.length)
    )
      ctx.addIssue({
        code: "custom",
        message: `${p.code}: a school program needs classes and sections.`,
      });
    if (
      p.academicModel === "coaching" &&
      (p.classes.length || p.sections.length)
    )
      ctx.addIssue({
        code: "custom",
        message: `${p.code}: a coaching program has no classes or sections (batches are set up on the Coaching screens).`,
      });
    for (const [klass, list] of Object.entries(p.classSubjects ?? {}))
      if (
        !p.classes.includes(klass) ||
        list.some((s) => !p.subjects.includes(s))
      )
        ctx.addIssue({
          code: "custom",
          message: `${p.code}: classSubjects for ${klass} names an unknown class or subject.`,
        });
    for (const [label, list] of [
      ["classes", p.classes],
      ["sections", p.sections],
      ["subjects", p.subjects],
    ] as const)
      if (new Set(list.map((v) => v.toLowerCase())).size !== list.length)
        ctx.addIssue({
          code: "custom",
          message: `${p.code}: ${label} repeat a name.`,
        });
  });

export const presetFileSchema = z
  .object({
    key: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      .min(2)
      .max(40),
    name: name(80),
    board: name(80),
    defaultLanguage: z.enum(["en", "hi"]),
    languages: z
      .array(z.enum(["en", "hi"]))
      .min(1)
      .max(2),
    academicYearStartMonth: z.number().int().min(1).max(12),
    programs: z.array(programSchema).min(1).max(3),
    features: z.array(z.enum(PRESET_FEATURES)).max(PRESET_FEATURES.length),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (!p.languages.includes(p.defaultLanguage))
      ctx.addIssue({
        code: "custom",
        message: "The default language must be one of the languages.",
      });
    if (new Set(p.languages).size !== p.languages.length)
      ctx.addIssue({ code: "custom", message: "A language is repeated." });
    if (new Set(p.programs.map((x) => x.code)).size !== p.programs.length)
      ctx.addIssue({ code: "custom", message: "A program code is repeated." });
    for (const f of p.features) {
      const needs = FEATURE_REQUIRES[f];
      if (
        needs &&
        !p.features.includes(needs as (typeof PRESET_FEATURES)[number])
      )
        ctx.addIssue({
          code: "custom",
          message: `${f} needs ${needs}, which is not listed.`,
        });
    }
  });
export type PresetFile = z.infer<typeof presetFileSchema>;

/** JSON with object keys sorted: PostgreSQL stores jsonb keys in its own order. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map(
        (k) =>
          `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`,
      )
      .join(",")}}`;
  return JSON.stringify(value);
}

export class PresetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PresetError";
  }
}

/** Reads and checks every preset file in a folder; any bad file stops the whole load. */
export function readPresetFiles(dir: string): PresetFile[] {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  if (!files.length) throw new PresetError(`No preset files in ${dir}.`);
  return files.map((file) => {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(join(dir, file), "utf8"));
    } catch {
      throw new PresetError(`${file} is not valid JSON.`);
    }
    const parsed = presetFileSchema.safeParse(raw);
    if (!parsed.success)
      throw new PresetError(
        `${file}: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(file)"} ${i.message}`).join("; ")}`,
      );
    if (`${parsed.data.key}.json` !== file)
      throw new PresetError(`${file}: the key must match the file name.`);
    return parsed.data;
  });
}

export function presetConfig(p: PresetFile): InstitutePresetConfig {
  return {
    defaultLanguage: p.defaultLanguage,
    languages: p.languages,
    academicYearStartMonth: p.academicYearStartMonth,
    programs: p.programs,
    features: p.features,
  };
}

/**
 * Stores the presets: new ones at version 1; a changed one goes up one version; an unchanged one is left alone.
 * Presets missing from the files are kept (institutes refer to them).
 */
export async function loadPresets(
  db: Database,
  presets: PresetFile[],
): Promise<
  { key: string; version: number; change: "new" | "updated" | "same" }[]
> {
  const ip = schema.institutePresets;
  return db.transaction(async (tx) => {
    const out: {
      key: string;
      version: number;
      change: "new" | "updated" | "same";
    }[] = [];
    for (const p of presets) {
      const config = presetConfig(p);
      const [existing] = await tx
        .select()
        .from(ip)
        .where(eq(ip.key, p.key))
        .for("update");
      if (!existing) {
        await tx.insert(ip).values({
          key: p.key,
          name: p.name,
          board: p.board,
          config,
        });
        out.push({ key: p.key, version: 1, change: "new" });
        continue;
      }
      const same =
        existing.name === p.name &&
        existing.board === p.board &&
        stable(existing.config) === stable(config);
      if (same) {
        out.push({ key: p.key, version: existing.version, change: "same" });
        continue;
      }
      await tx
        .update(ip)
        .set({
          name: p.name,
          board: p.board,
          config,
          version: sql`${ip.version} + 1`,
        })
        .where(eq(ip.key, p.key));
      out.push({
        key: p.key,
        version: existing.version + 1,
        change: "updated",
      });
    }
    return out;
  });
}

export async function listPresets(db: Database) {
  const ip = schema.institutePresets;
  return db
    .select({
      key: ip.key,
      name: ip.name,
      board: ip.board,
      version: ip.version,
    })
    .from(ip)
    .orderBy(ip.key);
}
