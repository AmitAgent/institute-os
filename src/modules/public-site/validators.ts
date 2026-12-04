import { z } from "zod";
import {
  optionalEmail,
  optionalPhone,
  optionalPostalCode,
  optionalText as contactText,
} from "@/modules/organisation/validators";

/** Input rules for the public website's editable content (ADR-0007). The database has matching limits. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    .optional()
    .transform((value) => (value ? value : null));

export const MAX_INTRO = 300;
export const MAX_ABOUT = 4000;
export const MAX_PROGRAM_SUMMARY = 1000;

export const updatePublicSiteSchema = z.object({
  publicIntro: optionalText(MAX_INTRO),
  publicAbout: optionalText(MAX_ABOUT),
  contactApproved: z.boolean(),
});

export const programPublicSchema = z.object({
  listed: z.boolean(),
  summary: optionalText(MAX_PROGRAM_SUMMARY),
});

export const branchPublicSchema = z
  .object({ listed: z.boolean(), contactApproved: z.boolean() })
  .refine((value) => !value.contactApproved || value.listed, {
    path: ["contactApproved"],
    message: "List the branch before approving its contact details.",
  });

/** The institute's own contact details (stored in tenant_settings, shown publicly only once approved). */
export const instituteContactSchema = z.object({
  contactPhone: optionalPhone,
  contactEmail: optionalEmail,
  addressLine: contactText(200),
  city: contactText(80),
  state: contactText(80),
  postalCode: optionalPostalCode,
});

export type InstituteContactInput = z.input<typeof instituteContactSchema>;
export type UpdatePublicSiteInput = z.input<typeof updatePublicSiteSchema>;
export type ProgramPublicInput = z.input<typeof programPublicSchema>;
export type BranchPublicInput = z.input<typeof branchPublicSchema>;
