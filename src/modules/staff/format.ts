import {
  EMPLOYMENT_STATUSES,
  STAFF_TYPES,
  type EmploymentStatus,
  type StaffType,
} from "@/lib/db/schema/staff";
import { messages } from "@/lib/messages";

export {
  EMPLOYMENT_STATUSES,
  STAFF_TYPES,
  type EmploymentStatus,
  type StaffType,
};

const m = messages.staff;

export const EMPLOYMENT_STATUS_LABELS: Record<EmploymentStatus, string> = {
  active: m.statusActive,
  on_leave: m.statusOnLeave,
  left: m.statusLeft,
};

/** Choices for the status field. Built on the server and passed down, so browser code imports no database code. */
export const employmentStatusOptions = EMPLOYMENT_STATUSES.map((value) => ({
  value,
  label: EMPLOYMENT_STATUS_LABELS[value],
}));

export const staffTypeOptions = STAFF_TYPES.map((value) => ({
  value,
  label: m.types[value],
}));

/** The designation as shown: the institute's own words for "other" when given. */
export function staffTypeLabel(
  type: StaffType | null,
  other: string | null,
): string {
  if (!type) return "—";
  return type === "other" && other ? other : m.types[type];
}

/** A `?type=` value from the address bar, or nothing when it is not a type. */
export function parseStaffType(value: unknown): StaffType | undefined {
  return STAFF_TYPES.find((type) => type === value);
}

/** A stored YYYY-MM-DD date as "5 Jan 2026", or the fallback when there is none. */
export function formatStaffDate(value: string | null, fallback = "—"): string {
  if (!value) return fallback;
  const date = new Date(`${value}T00:00:00Z`);
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export const TEACHER_KIND_LABELS = {
  class_teacher: m.kindClassTeacher,
  subject_teacher: m.kindSubjectTeacher,
  substitute: "Substitute",
} as const;

/** Role choices on the section page. A batch has subject teachers only. */
/** Substitutes come from approved leave (Phase 44), never from this choice. */
export const sectionRoleOptions = (
  ["class_teacher", "subject_teacher"] as const
).map((value) => ({ value, label: TEACHER_KIND_LABELS[value] }));
