import { z } from "zod";
import { NOTICE_AUDIENCE_SCOPES } from "@/lib/db/schema/communications";

export const idSchema = z.uuid();

/** A local date and time from a `datetime-local` field, read in the institute's time zone. Empty = not given. */
const localDateTime = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === "" ? undefined : value,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Enter a date and time.")
    .refine((value) => {
      const date = new Date(`${value}:00Z`);
      return (
        !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 16) === value &&
        value >= "2000-01-01" &&
        value <= "2100-12-31"
      );
    }, "Enter a real date and time.")
    .optional(),
);

/** One audience: the whole institute (no target), or one branch, program, class, section, batch or guardian. */
export const audienceSchema = z
  .object({
    scope: z.enum(NOTICE_AUDIENCE_SCOPES, "Choose who the notice is for."),
    targetId: idSchema.optional(),
  })
  .refine(
    (a) => (a.scope === "institute") === (a.targetId === undefined),
    "Choose who the notice is for.",
  );
export type AudienceInput = z.input<typeof audienceSchema>;

export const noticeDraftSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Enter a title.")
    .max(150, "Use at most 150 characters."),
  body: z
    .string()
    .trim()
    .min(1, "Write the notice.")
    .max(5000, "Use at most 5,000 characters."),
  expiresAt: localDateTime,
  audiences: z.array(audienceSchema).max(100, "Choose at most 100 audiences."),
});
export type NoticeDraftInput = z.input<typeof noticeDraftSchema>;

export const publishSchema = z.object({ publishAt: localDateTime });
export type PublishInput = z.input<typeof publishSchema>;
