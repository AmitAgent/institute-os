import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  auditBase,
  branchVisibility,
  lockUsablePair,
} from "@/modules/academics-school/shared";

const name = z.string().trim().min(1).max(50);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const courseSchema = z.object({ branchProgramId: z.uuid(), name });
export const slotSchema = z
  .object({
    weekday: z.number().int().min(1).max(7),
    startsAt: time,
    endsAt: time,
    room: z.string().trim().max(50).optional(),
  })
  .refine((s) => s.endsAt > s.startsAt, {
    message: "End time must be after start time",
  });
export const batchSchema = z.object({
  courseId: z.uuid(),
  name,
  capacity: z.number().int().positive().max(10000).optional(),
  slots: z.array(slotSchema).min(1).max(21),
});

export class NotCoachingProgramError extends Error {}
export class CourseUnavailableError extends Error {}

export async function createCourse(
  db: Database,
  context: AccessContext,
  input: z.input<typeof courseSchema>,
) {
  assertCan(context, "academics.manage");
  const data = courseSchema.parse(input);
  return db.transaction(async (tx) => {
    const pair = await lockUsablePair(tx, context, data.branchProgramId);
    if (pair.academicModel !== "coaching") throw new NotCoachingProgramError();
    const [row] = await tx
      .insert(schema.coachingCourses)
      .values({
        tenantId: context.tenantId,
        branchId: pair.branchId,
        branchProgramId: pair.id,
        name: data.name,
      })
      .returning();
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "coaching_course.created",
      resourceType: "coaching_course",
      resourceId: row!.id,
      newValues: { name: data.name },
    });
    return row!;
  });
}

export async function createBatch(
  db: Database,
  context: AccessContext,
  input: z.input<typeof batchSchema>,
) {
  assertCan(context, "academics.manage");
  const data = batchSchema.parse(input);
  const c = schema.coachingCourses;
  return db.transaction(async (tx) => {
    const [course] = await tx
      .select()
      .from(c)
      .where(
        and(
          eq(c.tenantId, context.tenantId),
          eq(c.id, data.courseId),
          isNull(c.archivedAt),
        ),
      )
      .for("share");
    if (!course || !canAccessBranch(context, course.branchId))
      throw new CourseUnavailableError();
    await lockUsablePair(tx, context, course.branchProgramId);
    const [batch] = await tx
      .insert(schema.coachingBatches)
      .values({
        tenantId: context.tenantId,
        courseId: course.id,
        name: data.name,
        capacity: data.capacity,
      })
      .returning();
    await tx.insert(schema.coachingBatchSlots).values(
      data.slots.map((slot) => ({
        ...slot,
        tenantId: context.tenantId,
        batchId: batch!.id,
      })),
    );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "coaching_batch.created",
      resourceType: "coaching_batch",
      resourceId: batch!.id,
      newValues: { name: data.name },
    });
    return batch!;
  });
}

export async function listCourses(db: Database, context: AccessContext) {
  assertCan(context, "academics.read");
  const c = schema.coachingCourses;
  return db
    .select()
    .from(c)
    .where(
      and(
        eq(c.tenantId, context.tenantId),
        branchVisibility(context, c.branchId),
        isNull(c.archivedAt),
      ),
    )
    .orderBy(asc(c.name));
}
