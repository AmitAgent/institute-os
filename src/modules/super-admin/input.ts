import { z } from "zod";
import { MoneyError, parseRupees } from "@/modules/finance/money";

/** Shared checks for what the provider types (Phase 84). */
export class SuperInputError extends Error {
  constructor(
    message: string,
    readonly fieldErrors: Record<string, string> = {},
  ) {
    super(message);
    this.name = "SuperInputError";
  }
}

export function parseInput<T extends z.ZodType>(
  schema: T,
  input: unknown,
): z.output<T> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const fieldErrors: Record<string, string> = {};
  for (const issue of parsed.error.issues)
    fieldErrors[String(issue.path[0])] ??= issue.message;
  throw new SuperInputError(Object.values(fieldErrors)[0]!, fieldErrors);
}

/** The provider works in India; the server's clock may not. */
export const providerToday = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);

export const requiredText = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "This is needed.")
    .max(max, `At most ${max} characters.`);
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters.`)
    .transform((v) => v || null);

export const dayField = z.iso.date("Give a date.");
/** A day that has already come. */
export const pastDay = dayField.refine(
  (v) => v <= providerToday(),
  "This day has not come yet.",
);
export const optionalDay = z
  .literal("")
  .transform(() => null)
  .or(dayField);
export const optionalPastDay = z
  .literal("")
  .transform(() => null)
  .or(pastDay);

/** An Indian number may be typed without 91. Stored as digits with the country code. */
export const phoneField = z
  .string()
  .transform((v) => v.replace(/[\s()-]/g, "").replace(/^(\+|00)/, ""))
  .transform((v) => v.replace(/^0?([6-9]\d{9})$/, "91$1"))
  .pipe(z.string().regex(/^[1-9]\d{9,14}$/, "Give a full phone number."));
export const optionalPhone = z
  .string()
  .trim()
  .length(0)
  .transform(() => null)
  .or(phoneField);

export const rupeesField = z.string().transform((v, ctx) => {
  try {
    return parseRupees(v) as number;
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error;
    ctx.addIssue({ code: "custom", message: error.message });
    return z.NEVER;
  }
});

export const wholeNumber = (max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d{1,7}$/, "Give a whole number.")
    .transform(Number)
    .refine((n) => n <= max, `At most ${max}.`);
