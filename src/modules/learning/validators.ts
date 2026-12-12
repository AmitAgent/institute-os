import { z } from "zod";

export const idSchema = z.uuid();

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date.")
  .refine((value) => {
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
  }, "Enter a real date.");

export const groupSchema = z.union([
  z.object({ sectionId: idSchema }),
  z.object({ batchId: idSchema }),
]);
export type LearningGroup = z.infer<typeof groupSchema>;

export const learningItemSchema = z
  .object({
    kind: z.enum(["homework", "resource"]),
    title: z.preprocess(
      (v) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : v),
      z
        .string()
        .min(1, "Enter a title.")
        .max(150, "Keep the title to 150 characters."),
    ),
    body: z
      .string()
      .trim()
      .max(5000, "Keep the text to 5000 characters.")
      .default(""),
    dueOn: z
      .preprocess((v) => (v === "" ? null : v), isoDate.nullable().optional())
      .transform((v) => v ?? null),
    subjectId: z
      .preprocess((v) => (v === "" ? null : v), idSchema.nullable().optional())
      .transform((v) => v ?? null),
    groups: z
      .array(groupSchema)
      .min(1, "Choose at least one class or batch.")
      .max(50, "Choose at most 50 classes or batches."),
    publish: z.boolean().default(false),
  })
  .superRefine((item, ctx) => {
    if (item.kind === "resource" && item.dueOn)
      ctx.addIssue({
        code: "custom",
        path: ["dueOn"],
        message: "A resource has no due date.",
      });
  });
export type LearningItemInput = z.input<typeof learningItemSchema>;
