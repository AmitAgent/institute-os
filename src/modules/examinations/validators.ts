import { z } from "zod";
import {
  COACHING_TEST_CATEGORIES,
  SCHOOL_EXAM_CATEGORIES,
} from "@/lib/db/schema";

export const idSchema = z.uuid();

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date.")
  .refine((value) => {
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
  }, "Enter a real date.");

const optionalDate = z
  .preprocess((v) => (v === "" ? null : v), isoDate.nullable().optional())
  .transform((v) => v ?? null);

const trimmed = (max: number, what: string) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : v),
    z
      .string()
      .min(1, `Enter ${what}.`)
      .max(max, `Keep ${what} to ${max} characters.`),
  );

/** A percentage with at most two decimals, 0 to 100. */
export const percentSchema = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, "Enter a percentage such as 33 or 32.5.")
  .refine((v) => Number(v) <= 100, "A percentage is at most 100.");

/** Marks with at most two decimals, 0 to 1000. Kept as text: the database stores exact decimals. */
export const marksValueSchema = z
  .string()
  .trim()
  .regex(/^\d{1,4}(\.\d{1,2})?$/, "Enter marks such as 45 or 45.5.")
  .refine((v) => Number(v) <= 1000, "Marks are at most 1000.");

export const gradeScaleSchema = z
  .object({
    name: trimmed(80, "a name"),
    passPercent: percentSchema.refine(
      (v) => Number(v) > 0,
      "The pass percentage must be above 0.",
    ),
    bands: z
      .array(
        z.object({
          minPercent: percentSchema,
          grade: trimmed(10, "a grade"),
        }),
      )
      .min(2, "A scale needs at least two grades.")
      .max(20, "A scale has at most 20 grades."),
  })
  .superRefine((scale, ctx) => {
    const mins = scale.bands.map((b) => Number(b.minPercent));
    if (!mins.includes(0))
      ctx.addIssue({
        code: "custom",
        path: ["bands"],
        message: "The lowest grade must start at 0%.",
      });
    if (new Set(mins).size !== mins.length)
      ctx.addIssue({
        code: "custom",
        path: ["bands"],
        message: "Two grades start at the same percentage.",
      });
    const grades = scale.bands.map((b) => b.grade.toLowerCase());
    if (new Set(grades).size !== grades.length)
      ctx.addIssue({
        code: "custom",
        path: ["bands"],
        message: "Two grades have the same name.",
      });
  });
export type GradeScaleInput = z.input<typeof gradeScaleSchema>;

export const examinationSchema = z
  .object({
    kind: z.enum(["school", "coaching"]),
    category: z.string(),
    name: trimmed(120, "a name"),
    /** School: the class and academic year. Coaching: the batch. */
    classId: idSchema.optional(),
    academicYearId: idSchema.optional(),
    batchId: idSchema.optional(),
    gradeScaleId: idSchema,
    startsOn: optionalDate,
    endsOn: optionalDate,
  })
  .superRefine((exam, ctx) => {
    const categories: readonly string[] =
      exam.kind === "school"
        ? SCHOOL_EXAM_CATEGORIES
        : COACHING_TEST_CATEGORIES;
    if (!categories.includes(exam.category))
      ctx.addIssue({
        code: "custom",
        path: ["category"],
        message: "Choose a type.",
      });
    if (exam.kind === "school") {
      if (!exam.classId)
        ctx.addIssue({
          code: "custom",
          path: ["classId"],
          message: "Choose a class.",
        });
      if (!exam.academicYearId)
        ctx.addIssue({
          code: "custom",
          path: ["academicYearId"],
          message: "Choose an academic year.",
        });
    } else if (!exam.batchId) {
      ctx.addIssue({
        code: "custom",
        path: ["batchId"],
        message: "Choose a batch.",
      });
    }
    if (exam.startsOn && exam.endsOn && exam.startsOn > exam.endsOn)
      ctx.addIssue({
        code: "custom",
        path: ["endsOn"],
        message: "The last day cannot be before the first.",
      });
  });
export type ExaminationInput = z.input<typeof examinationSchema>;

export const examinationUpdateSchema = z
  .object({
    category: z.string(),
    name: trimmed(120, "a name"),
    gradeScaleId: idSchema,
    startsOn: optionalDate,
    endsOn: optionalDate,
  })
  .refine((e) => !(e.startsOn && e.endsOn && e.startsOn > e.endsOn), {
    path: ["endsOn"],
    message: "The last day cannot be before the first.",
  });
export type ExaminationUpdateInput = z.input<typeof examinationUpdateSchema>;

const optionalMarks = z
  .preprocess(
    (v) => (v === "" ? null : v),
    marksValueSchema.nullable().optional(),
  )
  .transform((v) => v ?? null);

function checkPassMarks(
  paper: { maxMarks: string; passMarks: string | null },
  ctx: z.RefinementCtx,
) {
  if (paper.passMarks === null) return;
  if (Number(paper.passMarks) <= 0)
    ctx.addIssue({
      code: "custom",
      path: ["passMarks"],
      message: "Pass marks must be above 0.",
    });
  else if (Number(paper.passMarks) > Number(paper.maxMarks))
    ctx.addIssue({
      code: "custom",
      path: ["passMarks"],
      message: "Pass marks cannot be more than the maximum.",
    });
}

const paperFields = z.object({
  subjectId: idSchema,
  maxMarks: marksValueSchema.refine(
    (v) => Number(v) > 0,
    "Maximum marks must be above 0.",
  ),
  passMarks: optionalMarks,
  heldOn: optionalDate,
});

export const paperSchema = paperFields.superRefine(checkPassMarks);
export type PaperInput = z.input<typeof paperSchema>;
export const paperUpdateSchema = paperFields
  .omit({ subjectId: true })
  .superRefine(checkPassMarks);
export type PaperUpdateInput = z.input<typeof paperUpdateSchema>;
