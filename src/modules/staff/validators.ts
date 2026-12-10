import { z } from "zod";
import { EMPLOYMENT_STATUSES } from "@/lib/db/schema/staff";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date as YYYY-MM-DD.")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return (
      !Number.isNaN(date.getTime()) &&
      date.toISOString().slice(0, 10) === value &&
      value >= "1950-01-01" &&
      value <= "2100-12-31"
    );
  }, "Enter a real date.");

/** Empty text from a form means "not given". */
const optional = <T extends z.ZodType>(inner: T) =>
  z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    inner.optional(),
  );

/**
 * One staff record (Phase 14A). Only identity and employment facts: no payroll, salary, leave, HR documents or
 * emergency contacts (README §12, excluded from Phase 14). A leaving date only makes sense for someone who has left.
 */
export const staffSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(1, "Enter the person's name.")
      .max(100, "Use at most 100 characters."),
    homeBranchId: z.uuid("Choose a branch."),
    employmentStatus: z.enum(EMPLOYMENT_STATUSES, "Choose a status."),
    subjectExpertise: optional(
      z.string().trim().max(200, "Use at most 200 characters."),
    ),
    joinedOn: optional(isoDate),
    leftOn: optional(isoDate),
  })
  .superRefine((data, ctx) => {
    if (data.leftOn && data.employmentStatus !== "left") {
      ctx.addIssue({
        code: "custom",
        path: ["leftOn"],
        message: "Only give a leaving date when the status is “Left”.",
      });
    }
    if (data.leftOn && data.joinedOn && data.leftOn < data.joinedOn) {
      ctx.addIssue({
        code: "custom",
        path: ["leftOn"],
        message: "The leaving date cannot be before the joining date.",
      });
    }
  });

export const idSchema = z.uuid();

export type StaffInput = z.input<typeof staffSchema>;
export type StaffData = z.output<typeof staffSchema>;
