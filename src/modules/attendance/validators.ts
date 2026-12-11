import { z } from "zod";
import { ATTENDANCE_STATUSES } from "@/lib/db/schema/attendance";

export const idSchema = z.uuid();

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date as YYYY-MM-DD.")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return (
      !Number.isNaN(date.getTime()) &&
      date.toISOString().slice(0, 10) === value &&
      value >= "2000-01-01" &&
      value <= "2100-12-31"
    );
  }, "Enter a real date.");

/** The default label when a school or batch has one sitting a day. */
export const DEFAULT_SESSION_LABEL = "Day";

/** Spaces are collapsed so "Period  1" and "Period 1" are the same sitting. */
export const sessionLabelSchema = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() === ""
      ? DEFAULT_SESSION_LABEL
      : typeof value === "string"
        ? value.trim().replace(/\s+/g, " ")
        : value,
  z.string().min(1).max(40, "Use at most 40 characters for the session."),
);

/** A section or a batch, written `section:<id>` or `batch:<id>` (one form select carries both kinds). */
export const groupSchema = z.union([
  z.object({ sectionId: idSchema }),
  z.object({ batchId: idSchema }),
]);
export type AttendanceGroup = z.infer<typeof groupSchema>;

export function parseGroupKey(value: string): AttendanceGroup | null {
  const [kind, id] = value.split(":");
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) return null;
  if (kind === "section") return { sectionId: parsed.data };
  if (kind === "batch") return { batchId: parsed.data };
  return null;
}

export const groupKey = (group: AttendanceGroup) =>
  "sectionId" in group
    ? `section:${group.sectionId}`
    : `batch:${group.batchId}`;

export const openSessionSchema = z.object({
  group: groupSchema,
  date: isoDate,
  label: sessionLabelSchema,
});
export type OpenSessionInput = z.input<typeof openSessionSchema>;

export const attendanceStatusSchema = z.enum(
  ATTENDANCE_STATUSES,
  "Choose present, absent, late or leave.",
);

export const marksSchema = z
  .array(z.object({ enrollmentId: idSchema, status: attendanceStatusSchema }))
  .max(500);
export type AttendanceMark = z.infer<typeof marksSchema>[number];

export const correctionSchema = z.object({
  recordId: idSchema,
  status: attendanceStatusSchema,
  reason: z
    .string()
    .trim()
    .min(3, "Give a reason of at least 3 characters.")
    .max(300, "Use at most 300 characters."),
});
export type CorrectionInput = z.input<typeof correctionSchema>;
