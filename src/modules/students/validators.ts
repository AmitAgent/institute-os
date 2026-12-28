import { z } from "zod";
import { emailSchema } from "@/modules/identity-access/password-policy";
import {
  ACCESS_STATUSES,
  GENDERS,
  GUARDIAN_ACCESS_AREAS,
  GUARDIAN_RELATIONSHIPS,
  VERIFICATION_METHODS,
} from "@/lib/db/schema/students";
import {
  EARLIEST_DATE_OF_BIRTH,
  MAX_NAME_LENGTH,
  MAX_PHONE_DIGITS,
  MAX_PHONE_LENGTH,
  MAX_REASON_LENGTH,
  MAX_SEARCH_LENGTH,
  MIN_PHONE_DIGITS,
  MIN_REASON_LENGTH,
} from "./constants";

/**
 * Input rules for students, guardians and links (ADR-0009). Everything the browser sends is untrusted, so this
 * runs on the server. Text is trimmed; an empty optional value becomes null.
 */
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

export const personName = (label: string) =>
  z
    .string({ error: `Enter ${label}.` })
    .trim()
    .min(1, `Enter ${label}.`)
    .max(MAX_NAME_LENGTH, `Use at most ${MAX_NAME_LENGTH} characters.`)
    .refine(
      (value) => !CONTROL_CHARS.test(value),
      "Use letters and numbers only.",
    );

export const phone = z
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

/** The date part of a timestamp, as YYYY-MM-DD. */
const isoDate = (date: Date) => date.toISOString().slice(0, 10);

/** `YYYY-MM-DD` that is a real calendar date, not in the future, and not before 1990. Empty means "not given". */
export const dateOfBirth = z
  .string()
  .optional()
  .transform((value) => (value ?? "").trim())
  .pipe(
    z.string().refine((value) => {
      if (value === "") return true;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const parsed = new Date(`${value}T00:00:00Z`);
      if (Number.isNaN(parsed.getTime()) || isoDate(parsed) !== value) {
        return false;
      }
      // One day of slack: the institute's calendar day can be ahead of UTC.
      const latest = new Date(Date.now() + 24 * 60 * 60 * 1000);
      return value >= EARLIEST_DATE_OF_BIRTH && value <= isoDate(latest);
    }, "Enter a real date of birth, or leave it empty."),
  )
  .transform((value) => (value ? value : null));

/** Empty means "not recorded". Not sent at all means "leave it as it is". */
export const gender = z
  .union([z.enum(GENDERS), z.literal("")], { error: "Choose from the list." })
  .transform((value) => (value === "" ? null : value));
export const guardianEmail = z
  .string()
  .trim()
  .transform((value, ctx) => {
    if (value === "") return null;
    const parsed = emailSchema.safeParse(value);
    if (parsed.success) return parsed.data;
    ctx.addIssue("Enter a complete email address, or leave it empty.");
    return z.NEVER;
  });

export const studentInputSchema = z.object({
  fullName: personName("the student's full name"),
  dateOfBirth,
  gender: gender.optional(),
});
export type StudentInput = z.input<typeof studentInputSchema>;
export type StudentData = z.output<typeof studentInputSchema>;

export const guardianInputSchema = z.object({
  fullName: personName("the guardian's full name"),
  phone,
  email: guardianEmail.optional(),
});
export type GuardianInput = z.input<typeof guardianInputSchema>;
export type GuardianData = z.output<typeof guardianInputSchema>;

export const relationshipSchema = z.enum(GUARDIAN_RELATIONSHIPS, {
  error: "Choose how this person is related to the student.",
});

/** The editable parts of a link. Messaging consent is never assumed, so it is a deliberate yes. */
export const linkDetailsSchema = z.object({
  relationshipType: relationshipSchema,
  isPrimaryContact: z.boolean().default(false),
  mayReceiveMessages: z.boolean().default(false),
  mayAppearInPromos: z.boolean().default(false),
  permittedAccess: z
    .array(z.enum(GUARDIAN_ACCESS_AREAS, { error: "Choose from the list." }))
    .default([])
    .transform((areas) =>
      GUARDIAN_ACCESS_AREAS.filter((a) => areas.includes(a)),
    ),
});
export type LinkDetailsInput = z.input<typeof linkDetailsSchema>;
export type LinkDetailsData = z.output<typeof linkDetailsSchema>;

export const verificationMethodSchema = z.enum(VERIFICATION_METHODS, {
  error: "Choose how you checked the relationship.",
});

/** Why a link is being revoked. It is kept in the activity log, so it must not carry names or phone numbers. */
export const revokeReasonSchema = z
  .string({ error: "Give a short reason." })
  .trim()
  .min(MIN_REASON_LENGTH, "Give a short reason.")
  .max(MAX_REASON_LENGTH, `Use at most ${MAX_REASON_LENGTH} characters.`)
  .refine(
    (value) => !CONTROL_CHARS.test(value),
    "Use letters and numbers only.",
  );

export const idSchema = z.uuid();
export const accessStatusSchema = z.enum(ACCESS_STATUSES);

/** A name search from a query string: trimmed and capped. Anything else becomes "no search". */
export function parseSearch(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().slice(0, MAX_SEARCH_LENGTH);
  return text === "" || CONTROL_CHARS.test(text) ? null : text;
}

/** One message per field, taken from a failed parse. */
export function fieldErrorsFrom(error: z.ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "");
    if (field && !(field in fieldErrors)) fieldErrors[field] = issue.message;
  }
  return fieldErrors;
}
