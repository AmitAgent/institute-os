import { z } from "zod";
import { ACADEMIC_MODELS } from "@/lib/db/schema";

/**
 * Input rules for branches and programs (README §6, ADR-0006). The database has matching CHECK
 * constraints; these give people a readable message first. Empty optional text becomes null.
 */
const code = z
  .string()
  .trim()
  .toLowerCase()
  .max(32, "Use at most 32 characters.")
  .regex(
    /^[a-z0-9]+(-[a-z0-9]+)*$/,
    'Use lowercase letters, numbers and single hyphens, for example "north-campus".',
  );

const name = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(100, "Use at most 100 characters.");

export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .optional()
    .transform((value) => (value ? value : null));

export const optionalPhone = optionalText(20).refine(
  (value) => value === null || /^[0-9+()\-\s]{6,20}$/.test(value),
  "Enter a phone number using digits, spaces, + ( ) and -.",
);

export const optionalEmail = optionalText(254).refine(
  (value) => value === null || z.email().safeParse(value).success,
  "Enter a valid email address.",
);

export const optionalPostalCode = optionalText(10).refine(
  (value) => value === null || /^[A-Za-z0-9][A-Za-z0-9 -]{2,9}$/.test(value),
  "Enter a valid postal code.",
);

const branchFields = {
  name,
  addressLine: optionalText(200),
  city: optionalText(80),
  state: optionalText(80),
  postalCode: optionalPostalCode,
  contactPhone: optionalPhone,
  contactEmail: optionalEmail,
};

export const createBranchSchema = z.object({ code, ...branchFields });
/** The code is fixed at creation, so it is not part of an update. */
export const updateBranchSchema = z.object(branchFields);

const programFields = { name, description: optionalText(500) };

export const createProgramSchema = z.object({
  code,
  academicModel: z.enum(ACADEMIC_MODELS, {
    error: "Choose school-style or coaching-style.",
  }),
  ...programFields,
});
/** Code and academic model are fixed at creation (ADR-0006), so they are not part of an update. */
export const updateProgramSchema = z.object(programFields);

export const idSchema = z.uuid();
export const branchProgramSchema = z.object({
  branchId: z.uuid(),
  programId: z.uuid(),
});

export type CreateBranchInput = z.input<typeof createBranchSchema>;
export type UpdateBranchInput = z.input<typeof updateBranchSchema>;
export type CreateProgramInput = z.input<typeof createProgramSchema>;
export type UpdateProgramInput = z.input<typeof updateProgramSchema>;
