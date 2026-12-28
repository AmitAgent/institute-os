import { z } from "zod";
import {
  EMPLOYMENT_STATUSES,
  STAFF_TYPES,
  TEACHER_ASSIGNMENT_KINDS,
} from "@/lib/db/schema/staff";
import { messages } from "@/lib/messages";
import { phone } from "@/modules/students/validators";

export const isoDate = z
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
 * One staff record (Phase 14A). Identity and employment facts, the designation and an emergency contact (ADR-0108): no
 * payroll, salary or HR documents. A leaving date only makes sense for someone who has left. The emergency contact is
 * all empty, or has at least a name and a phone number.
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
    staffType: optional(z.enum(STAFF_TYPES, messages.staff.typeInvalid)),
    staffTypeOther: optional(
      z.string().trim().max(60, "Use at most 60 characters."),
    ),
    emergencyContactName: optional(
      z.string().trim().max(100, "Use at most 100 characters."),
    ),
    emergencyContactRelation: optional(
      z.string().trim().max(50, "Use at most 50 characters."),
    ),
    emergencyContactPhone: optional(phone),
  })
  .superRefine((data, ctx) => {
    const hasContact = Boolean(
      data.emergencyContactName ||
      data.emergencyContactRelation ||
      data.emergencyContactPhone,
    );
    if (hasContact && !data.emergencyContactName) {
      ctx.addIssue({
        code: "custom",
        path: ["emergencyContactName"],
        message: messages.staff.emergencyNameNeeded,
      });
    }
    if (hasContact && !data.emergencyContactPhone) {
      ctx.addIssue({
        code: "custom",
        path: ["emergencyContactPhone"],
        message: messages.staff.emergencyPhoneNeeded,
      });
    }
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

const endsAfterStart = (data: {
  startsOn: string;
  endsOn?: string | undefined;
}) => !data.endsOn || data.endsOn >= data.startsOn;
const endsMessage = {
  message: "The last day cannot be before the start date.",
  path: ["endsOn"],
};

/** Place a staff member at one branch-program pair from `startsOn`, optionally until `endsOn` (inclusive). */
export const staffAssignmentSchema = z
  .object({
    staffId: z.uuid(),
    branchProgramId: z.uuid(),
    startsOn: isoDate,
    endsOn: optional(isoDate),
  })
  .refine(endsAfterStart, endsMessage);

/**
 * A class teacher of a section (no subject), or a subject teacher of a section or a batch. Exactly one of `sectionId`
 * and `batchId`. The branch, program and course always come from the group, never from the input.
 */
export const teacherAssignmentSchema = z
  .object({
    staffId: z.uuid(),
    // Substitutes are made from approved leave (Phase 44), never through this form.
    kind: z.enum(
      TEACHER_ASSIGNMENT_KINDS.filter((k) => k !== "substitute") as [
        "class_teacher",
        "subject_teacher",
      ],
    ),
    sectionId: optional(z.uuid()),
    batchId: optional(z.uuid()),
    subjectId: optional(z.uuid()),
    startsOn: isoDate,
    endsOn: optional(isoDate),
  })
  .refine((d) => Boolean(d.sectionId) !== Boolean(d.batchId), {
    message: "Choose either a class section or a batch.",
    path: ["sectionId"],
  })
  .refine((d) => d.kind !== "class_teacher" || (d.sectionId && !d.subjectId), {
    message: "A class teacher is for a class section, without a subject.",
    path: ["kind"],
  })
  .refine((d) => d.kind !== "subject_teacher" || Boolean(d.subjectId), {
    message: "Choose a subject.",
    path: ["subjectId"],
  })
  .refine(endsAfterStart, endsMessage);

export const endAssignmentSchema = z.object({ endsOn: optional(isoDate) });

export type StaffInput = z.input<typeof staffSchema>;
export type StaffData = z.output<typeof staffSchema>;
export type StaffAssignmentInput = z.input<typeof staffAssignmentSchema>;
export type TeacherAssignmentInput = z.input<typeof teacherAssignmentSchema>;
