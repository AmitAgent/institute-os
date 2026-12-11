import type { AttendanceMark } from "./validators";

/**
 * Marks from the marking form: fields named `mark:<enrollmentId>` with a status as the value. Anything else in the
 * form is ignored. The values are only ever used through `marksSchema`, which refuses unknown statuses and bad ids.
 */
export function marksFromForm(form: FormData): AttendanceMark[] {
  const marks: AttendanceMark[] = [];
  for (const [key, value] of form.entries()) {
    if (!key.startsWith("mark:") || typeof value !== "string") continue;
    marks.push({
      enrollmentId: key.slice("mark:".length),
      status: value as AttendanceMark["status"],
    });
  }
  return marks;
}
