import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  GROWTH_DIMENSION_KEYS,
  GROWTH_STAGES,
  type GrowthDimensionKey,
  type GrowthStage,
} from "@/lib/db/schema";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { assertFeature } from "@/modules/operations/feature-flags";
import { GrowthError } from "./errors";

/**
 * Stage rubrics (Phase 70, ADR-0075): configuration files in `config/growth-rubrics`, loaded into an institute, then
 * worded by its teachers. Levels are short words, never numbers; the early years have none.
 */
export const GROWTH_FLAG = "students.growth" as const;
export const RUBRIC_DIR = path.join(process.cwd(), "config", "growth-rubrics");

const level = z
  .string()
  .min(1)
  .max(40)
  .refine((v) => !/[0-9]/.test(v), "Levels are words, never numbers.");

export const rubricFileSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
    name: z.string().min(1).max(80),
    stage: z.enum(GROWTH_STAGES),
    appliesTo: z.string().min(1).max(120),
    levels: z.array(level).max(5),
    dimensions: z
      .array(
        z
          .object({
            key: z.enum(GROWTH_DIMENSION_KEYS),
            name: z.string().min(1).max(60),
            meaning: z.string().min(1).max(400),
            evidenceHint: z.string().min(1).max(300),
          })
          .strict(),
      )
      .min(1),
  })
  .strict()
  .refine((r) => r.stage !== "early_years" || r.levels.length === 0, {
    message: "The early years have no levels.",
  })
  .refine(
    (r) => new Set(r.dimensions.map((d) => d.key)).size === r.dimensions.length,
    { message: "A dimension appears twice." },
  );
export type RubricFile = z.infer<typeof rubricFileSchema>;

/** Reads and checks every rubric file; throws with the file name on the first bad one. */
export function readRubricFiles(dir = RUBRIC_DIR): RubricFile[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => {
      const parsed = rubricFileSchema.safeParse(
        JSON.parse(readFileSync(path.join(dir, f), "utf8")),
      );
      if (!parsed.success)
        throw new Error(`${f}: ${parsed.error.issues[0]?.message}`);
      return parsed.data;
    });
}

/**
 * Adds the default rubrics and dimensions the institute does not have yet. Never changes existing ones (teachers may
 * have reworded them). Script-callable with `context = null` (the provider's command).
 */
export async function loadDefaultRubrics(
  db: Database,
  context: AccessContext | { tenantId: string; userId: null },
  files: RubricFile[] = readRubricFiles(),
): Promise<{ rubrics: number; dimensions: number }> {
  if ("membershipId" in context) assertCan(context, "growth.manage");
  const r = schema.growthRubrics;
  const d = schema.growthDimensions;
  return db.transaction(async (tx) => {
    let rubrics = 0;
    let dimensions = 0;
    for (const file of files) {
      const [inserted] = await tx
        .insert(r)
        .values({
          tenantId: context.tenantId,
          key: file.key,
          name: file.name,
          stage: file.stage,
          appliesTo: file.appliesTo,
          levels: file.levels,
        })
        .onConflictDoNothing()
        .returning({ id: r.id });
      if (inserted) rubrics++;
      const [rubric] = await tx
        .select({ id: r.id })
        .from(r)
        .where(and(eq(r.tenantId, context.tenantId), eq(r.key, file.key)));
      for (const [position, dim] of file.dimensions.entries()) {
        const [added] = await tx
          .insert(d)
          .values({
            tenantId: context.tenantId,
            rubricId: rubric!.id,
            key: dim.key,
            name: dim.name,
            meaning: dim.meaning,
            evidenceHint: dim.evidenceHint,
            position,
          })
          .onConflictDoNothing()
          .returning({ id: d.id });
        if (added) dimensions++;
      }
    }
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "membershipId" in context ? "app" : "script",
      action: "growth.rubrics_loaded",
      resourceType: "growth_rubric",
      resourceId: context.tenantId,
      newValues: { rubrics, dimensions },
      requestId: "membershipId" in context ? (context.requestId ?? null) : null,
    });
    return { rubrics, dimensions };
  });
}

export type RubricView = {
  id: string;
  key: string;
  name: string;
  stage: GrowthStage;
  appliesTo: string;
  levels: string[];
  dimensions: {
    id: string;
    key: GrowthDimensionKey;
    name: string;
    meaning: string;
    evidenceHint: string;
  }[];
};

/** The institute's rubrics with their dimensions, for anyone who writes or manages profiles. */
export async function listRubrics(
  db: Database,
  context: AccessContext,
): Promise<RubricView[]> {
  if (!can(context, "growth.record") && !can(context, "growth.manage"))
    return [];
  const r = schema.growthRubrics;
  const d = schema.growthDimensions;
  const rubrics = await db
    .select()
    .from(r)
    .where(and(eq(r.tenantId, context.tenantId), eq(r.archived, false)))
    .orderBy(asc(r.key));
  const dims = await db
    .select()
    .from(d)
    .where(eq(d.tenantId, context.tenantId))
    .orderBy(asc(d.position));
  const order = GROWTH_STAGES as readonly string[];
  return rubrics
    .sort(
      (a, b) =>
        order.indexOf(a.stage) - order.indexOf(b.stage) ||
        a.key.localeCompare(b.key, "en", { numeric: true }),
    )
    .map((x) => ({
      id: x.id,
      key: x.key,
      name: x.name,
      stage: x.stage,
      appliesTo: x.appliesTo,
      levels: x.levels,
      dimensions: dims
        .filter((y) => y.rubricId === x.id)
        .map((y) => ({
          id: y.id,
          key: y.key,
          name: y.name,
          meaning: y.meaning,
          evidenceHint: y.evidenceHint,
        })),
    }));
}

export const dimensionSchema = z.object({
  dimensionId: z.uuid(),
  name: z.string().trim().min(1, "Give it a name.").max(60),
  meaning: z.string().trim().min(1, "Say what it means.").max(400),
  evidenceHint: z
    .string()
    .trim()
    .min(1, "Say what evidence supports it.")
    .max(300),
});

/** Rewords a dimension (with teachers). Its key and rubric never change. */
export async function updateDimension(
  db: Database,
  context: AccessContext,
  input: z.input<typeof dimensionSchema>,
): Promise<void> {
  assertCan(context, "growth.manage");
  await assertFeature(db, context.tenantId, GROWTH_FLAG);
  const data = dimensionSchema.parse(input);
  const d = schema.growthDimensions;
  await db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(d)
      .where(and(eq(d.tenantId, context.tenantId), eq(d.id, data.dimensionId)))
      .for("update");
    if (!before) throw new GrowthError("Not found.", "not_found");
    await tx
      .update(d)
      .set({
        name: data.name,
        meaning: data.meaning,
        evidenceHint: data.evidenceHint,
      })
      .where(and(eq(d.tenantId, context.tenantId), eq(d.id, before.id)));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "growth.dimension_updated",
      resourceType: "growth_dimension",
      resourceId: before.id,
      previousValues: {
        name: before.name,
        meaning: before.meaning,
        evidenceHint: before.evidenceHint,
      },
      newValues: data,
      requestId: context.requestId ?? null,
    });
  });
}
