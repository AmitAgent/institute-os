import { z } from "zod";
import { ENQUIRY_STATUSES } from "@/lib/db/schema/admissions";
import {
  MAX_MESSAGE_LENGTH,
  MAX_NAME_LENGTH,
  MAX_PHONE_DIGITS,
  MAX_PHONE_LENGTH,
  MIN_PHONE_DIGITS,
} from "./constants";

/**
 * Input rules for the public enquiry form and the staff status change (ADR-0008). Everything the browser sends
 * is untrusted, so this runs on the server. Text is trimmed; an empty optional value becomes null.
 */
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;
const CONTROL_CHARS_EXCEPT_NEWLINE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const personName = (label: string) =>
  z
    .string({ error: `Enter ${label}.` })
    .trim()
    .min(1, `Enter ${label}.`)
    .max(MAX_NAME_LENGTH, `Use at most ${MAX_NAME_LENGTH} characters.`)
    .refine(
      (value) => !CONTROL_CHARS.test(value),
      "Use letters and numbers only.",
    );

const phone = z
  .string({ error: "Enter a phone number." })
  .trim()
  .min(1, "Enter a phone number.")
  .max(MAX_PHONE_LENGTH, `Use at most ${MAX_PHONE_LENGTH} characters.`)
  .regex(
    /^[0-9+()\-\s]+$/,
    "Enter a phone number using digits, spaces, + ( ) and -.",
  )
  .refine((value) => {
    const digits = value.replace(/\D/g, "").length;
    return digits >= MIN_PHONE_DIGITS && digits <= MAX_PHONE_DIGITS;
  }, "Enter a complete phone number.");

/** Lines are kept; the text is only ever shown as plain text, never as HTML. */
const message = z
  .string()
  .optional()
  .transform((value) => (value ?? "").replace(/\r\n?/g, "\n").trim())
  .pipe(
    z
      .string()
      .max(MAX_MESSAGE_LENGTH, `Use at most ${MAX_MESSAGE_LENGTH} characters.`)
      .refine(
        (value) => !CONTROL_CHARS_EXCEPT_NEWLINE.test(value),
        "Use letters and numbers only.",
      ),
  )
  .transform((value) => (value ? value : null));

/** A branch or program is chosen by its public code, exactly as the website shows it. */
const publicCode = z
  .string()
  .optional()
  .transform((value) => (value ?? "").trim().toLowerCase())
  .pipe(
    z
      .string()
      .max(32, "Choose from the list.")
      .regex(/^([a-z0-9]+(-[a-z0-9]+)*)?$/, "Choose from the list."),
  )
  .transform((value) => (value ? value : null));

export const publicEnquirySchema = z.object({
  childName: personName("the child's name"),
  guardianName: personName("the parent or guardian's name"),
  phone,
  message,
  programCode: publicCode,
  branchCode: publicCode,
  consent: z.boolean().refine((value) => value, "Tick the box to continue."),
});

export type PublicEnquiryInput = z.input<typeof publicEnquirySchema>;
export type PublicEnquiryData = z.output<typeof publicEnquirySchema>;

export const enquiryStatusSchema = z.enum(ENQUIRY_STATUSES, {
  error: "Choose a status.",
});
export const enquiryIdSchema = z.uuid();

/** One message per field, taken from a failed parse. */
export function fieldErrorsFrom(error: z.ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "");
    if (field && !(field in fieldErrors)) fieldErrors[field] = issue.message;
  }
  return fieldErrors;
}
