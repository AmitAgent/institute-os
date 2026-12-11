import { z } from "zod";
import { SCHEDULE_KINDS } from "@/lib/db/schema/finance";
import { MoneyError, parseRupees } from "./money";

/** Empty text from a form means "not given". */
const optional = <T extends z.ZodType>(inner: T) =>
  z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    inner.optional(),
  );

/** Whole numbers typed into a form arrive as text. */
const wholeNumber = (min: number, max: number, message: string) =>
  z.preprocess(
    (value) =>
      typeof value === "string" && /^\d{1,3}$/.test(value.trim())
        ? Number(value.trim())
        : value,
    z.number(message).int(message).min(min, message).max(max, message),
  );

/** Rupee text such as "1,250.50" → paise, without floats. A number is taken as paise already. */
export const amountSchema = z
  .union([z.string(), z.number()])
  .transform((value, ctx) => {
    if (typeof value === "number") {
      if (Number.isSafeInteger(value) && value > 0) return value;
      ctx.addIssue({ code: "custom", message: "Enter an amount in rupees." });
      return z.NEVER;
    }
    try {
      return parseRupees(value);
    } catch (error) {
      ctx.addIssue({
        code: "custom",
        message:
          error instanceof MoneyError
            ? error.message
            : "Enter an amount in rupees.",
      });
      return z.NEVER;
    }
  });

export const feeHeadSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter a name.")
    .max(60, "Use at most 60 characters."),
});

/** The parts of a structure that may change after it is created. Its head and target are fixed. */
const termsShape = {
  name: z
    .string()
    .trim()
    .min(1, "Enter a name.")
    .max(100, "Use at most 100 characters."),
  amount: amountSchema,
  scheduleKind: z.enum(SCHEDULE_KINDS, "Choose how often it is charged."),
  intervalMonths: optional(
    wholeNumber(1, 24, "Enter a whole number of months from 1 to 24."),
  ),
  dueDay: optional(
    wholeNumber(1, 28, "Enter a day of the month from 1 to 28."),
  ),
};

type Terms = {
  scheduleKind: (typeof SCHEDULE_KINDS)[number];
  intervalMonths?: number | undefined;
};
function checkSchedule(data: Terms, ctx: z.RefinementCtx) {
  if (data.scheduleKind === "recurring" && data.intervalMonths === undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["intervalMonths"],
      message: "Enter how many months apart the fee is charged (1 = monthly).",
    });
  }
  if (data.scheduleKind === "one_time" && data.intervalMonths !== undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["intervalMonths"],
      message: "A one-time fee has no repeat interval. Leave it empty.",
    });
  }
}

export const feeStructureTermsSchema = z
  .object(termsShape)
  .superRefine(checkSchedule);

/**
 * A new structure: a fee head, a branch-program pair, optionally an academic year and ONE class or course, plus its
 * terms. The branch always comes from the pair.
 */
export const feeStructureSchema = z
  .object({
    feeHeadId: z.uuid("Choose a fee head."),
    branchProgramId: z.uuid("Choose a branch and program."),
    academicYearId: optional(z.uuid()),
    classId: optional(z.uuid()),
    courseId: optional(z.uuid()),
    ...termsShape,
  })
  .superRefine((data, ctx) => {
    checkSchedule(data, ctx);
    if (data.classId && data.courseId) {
      ctx.addIssue({
        code: "custom",
        path: ["classId"],
        message: "Choose a class or a course, not both.",
      });
    }
  });

export const idSchema = z.uuid();

export type FeeHeadInput = z.input<typeof feeHeadSchema>;
export type FeeStructureInput = z.input<typeof feeStructureSchema>;
export type FeeStructureTermsInput = z.input<typeof feeStructureTermsSchema>;
