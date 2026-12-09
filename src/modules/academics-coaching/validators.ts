import { z } from "zod";

const name = z.string().trim().min(1).max(50);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const courseSchema = z.object({ branchProgramId: z.uuid(), name });
export const renameCourseSchema = z.object({ name });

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

type Slot = z.infer<typeof slotSchema>;

/** Two slots on the same weekday must not overlap. Equal start times are caught by the database as well. */
function hasOverlap(slots: Slot[]): boolean {
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i]!;
      const b = slots[j]!;
      if (
        a.weekday === b.weekday &&
        a.startsAt < b.endsAt &&
        b.startsAt < a.endsAt
      ) {
        return true;
      }
    }
  }
  return false;
}

export const slotsSchema = z
  .array(slotSchema)
  .min(1)
  .max(21)
  .refine((slots) => !hasOverlap(slots), {
    message: "Two time slots on the same day overlap",
  });

export const batchSchema = z.object({
  courseId: z.uuid(),
  name,
  capacity: z.number().int().positive().max(10000).optional(),
  slots: slotsSchema,
});

export const updateBatchSchema = z.object({
  name,
  /** null clears the capacity (no limit). */
  capacity: z.number().int().positive().max(10000).nullable().optional(),
  slots: slotsSchema.optional(),
});

export const idSchema = z.uuid();

export type CourseInput = z.input<typeof courseSchema>;
export type BatchInput = z.input<typeof batchSchema>;
export type UpdateBatchInput = z.input<typeof updateBatchSchema>;
