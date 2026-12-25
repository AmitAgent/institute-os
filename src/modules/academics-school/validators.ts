import { z } from "zod";
import {
  EARLIEST_ACADEMIC_YEAR_START,
  MAX_ACADEMIC_YEAR_DAYS,
  MAX_NAME_LENGTH,
  MAX_SORT_ORDER,
} from "./constants";
import { daysBetween, isIsoDate } from "./format";

/**
 * Input rules for school academic structure (README §8.1, ADR-0011). The database has matching CHECK constraints;
 * these give people a readable message first. Names are trimmed and runs of spaces become one space, so spellings
 * that differ only in spacing are the same name (the unique index also ignores case).
 */
const name = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, " "))
  .pipe(
    z
      .string()
      .min(1, "Enter a name.")
      .max(MAX_NAME_LENGTH, `Use at most ${MAX_NAME_LENGTH} characters.`),
  );

const date = z
  .string()
  .trim()
  .refine(isIsoDate, "Enter a date as YYYY-MM-DD, for example 2026-04-01.");

const sortOrder = z
  .number("Enter a whole number.")
  .int("Enter a whole number.")
  .min(0, "Use 0 or more.")
  .max(MAX_SORT_ORDER, `Use at most ${MAX_SORT_ORDER}.`);

export const idSchema = z.uuid();

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;
const reasonText = z
  .string()
  .trim()
  .min(3, "Give a short reason.")
  .max(200, "Use at most 200 characters.")
  .refine(
    (value) => !CONTROL_CHARS.test(value),
    "Use letters and numbers only.",
  );
/** A reason that may be left empty. Stored in the activity log, so it must not carry names or phone numbers. */
const optionalReason = z
  .string()
  .trim()
  .transform((value) => (value === "" ? undefined : value))
  .pipe(reasonText.optional())
  .optional();

const yearFields = z.object({ name, startsOn: date, endsOn: date });

function checkYearDates(
  value: { startsOn: string; endsOn: string },
  ctx: z.RefinementCtx,
) {
  if (value.startsOn < EARLIEST_ACADEMIC_YEAR_START) {
    ctx.addIssue({
      code: "custom",
      path: ["startsOn"],
      message: "Use a start date in 2000 or later.",
    });
    return;
  }
  if (value.endsOn <= value.startsOn) {
    ctx.addIssue({
      code: "custom",
      path: ["endsOn"],
      message: "The end date must be after the start date.",
    });
    return;
  }
  if (daysBetween(value.startsOn, value.endsOn) > MAX_ACADEMIC_YEAR_DAYS) {
    ctx.addIssue({
      code: "custom",
      path: ["endsOn"],
      message: `An academic year can be at most ${MAX_ACADEMIC_YEAR_DAYS} days long. Check the end date.`,
    });
  }
}

export const academicYearSchema = yearFields.superRefine((value, ctx) => {
  // Only run the date rules when both dates are valid dates.
  if (isIsoDate(value.startsOn) && isIsoDate(value.endsOn)) {
    checkYearDates(value, ctx);
  }
});

export const createClassSchema = z.object({
  branchProgramId: idSchema,
  name,
  sortOrder: sortOrder.optional(),
});
/** The branch and program are fixed at creation (a trigger enforces it), so they are not part of an update. */
export const updateClassSchema = z.object({
  name,
  sortOrder: sortOrder.optional(),
});

export const createSectionSchema = z.object({
  classId: idSchema,
  academicYearId: idSchema,
  name,
});
/** A section's class and year are fixed at creation, so only the name can change. */
export const updateSectionSchema = z.object({ name });

export const createSubjectSchema = z.object({
  branchProgramId: idSchema,
  name,
  sortOrder: sortOrder.optional(),
});
export const updateSubjectSchema = z.object({
  name,
  sortOrder: sortOrder.optional(),
});

/** Place (or move) an enrollment. The class and year come from the section, never from the input. */
export const placeEnrollmentSchema = z.object({
  enrollmentId: idSchema,
  sectionId: idSchema,
  reason: optionalReason,
});
export const removePlacementSchema = z.object({
  enrollmentId: idSchema,
  academicYearId: idSchema,
  reason: reasonText,
});
/** Promote a section. Class, year and branch come from the two sections, never from the input. */
export const promoteSectionSchema = z.object({
  sectionId: idSchema,
  targetSectionId: z.uuid("Choose where the students go."),
  enrollmentIds: z
    .array(idSchema)
    .min(1, "Tick at least one student.")
    .max(500, "Promote at most 500 students at a time.")
    .transform((ids) => [...new Set(ids)].sort()),
});
export const copySectionsSchema = z.object({
  fromYearId: idSchema,
  toYearId: idSchema,
  branchProgramId: idSchema.optional(),
});

export type AcademicYearInput = z.input<typeof academicYearSchema>;
export type CreateClassInput = z.input<typeof createClassSchema>;
export type UpdateClassInput = z.input<typeof updateClassSchema>;
export type CreateSectionInput = z.input<typeof createSectionSchema>;
export type UpdateSectionInput = z.input<typeof updateSectionSchema>;
export type CreateSubjectInput = z.input<typeof createSubjectSchema>;
export type UpdateSubjectInput = z.input<typeof updateSubjectSchema>;
export type PlaceEnrollmentInput = z.input<typeof placeEnrollmentSchema>;
export type RemovePlacementInput = z.input<typeof removePlacementSchema>;
export type PromoteSectionInput = z.input<typeof promoteSectionSchema>;
export type CopySectionsInput = z.input<typeof copySectionsSchema>;
