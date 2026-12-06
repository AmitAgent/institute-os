import { z } from "zod";
import {
  DOCUMENT_STATUSES,
  DOCUMENT_TYPES,
} from "@/lib/db/schema/applications";
import {
  dateOfBirth,
  idSchema,
  personName,
  phone,
  revokeReasonSchema,
} from "@/modules/students/validators";

/**
 * Input rules for applications (ADR-0010). Everything the browser sends is untrusted, so this runs on the server.
 * The person-name, phone and date-of-birth rules are the same ones students and guardians use.
 */
export const applicationDetailsSchema = z.object({
  applicantName: personName("the child's full name"),
  dateOfBirth,
  guardianName: personName("the guardian's full name"),
  guardianPhone: phone,
});
export type ApplicationDetailsInput = z.input<typeof applicationDetailsSchema>;
export type ApplicationDetailsData = z.output<typeof applicationDetailsSchema>;

/** A new application typed in directly, with an optional branch. An empty branch means "not chosen yet". */
export const newApplicationSchema = applicationDetailsSchema.extend({
  branchId: z
    .string()
    .optional()
    .transform((value) => (value ?? "").trim())
    .pipe(
      z
        .string()
        .refine((value) => value === "" || idSchema.safeParse(value).success, {
          message: "Choose a branch from the list.",
        }),
    )
    .transform((value) => (value === "" ? null : value)),
});
export type NewApplicationInput = z.input<typeof newApplicationSchema>;

export const documentChangeSchema = z.object({
  documentType: z.enum(DOCUMENT_TYPES, { error: "Choose a document." }),
  status: z.enum(DOCUMENT_STATUSES, { error: "Choose a status." }),
});
export type DocumentChangeInput = z.input<typeof documentChangeSchema>;

export { idSchema, revokeReasonSchema as reasonSchema };
