import { eq } from "drizzle-orm";
import { z } from "zod";
import { getControlDb, schema, type Database } from "@/lib/db";
import {
  PROVIDER_INSTITUTE_KINDS,
  SETUP_FEE_MAX_PAISE,
  SETUP_FEE_MIN_PAISE,
} from "@/lib/db/schema";
import { auditedAction, type ProviderActor } from "./audit";
import {
  optionalDay,
  optionalPastDay,
  optionalPhone,
  optionalText,
  parseInput,
  rupeesField,
} from "./input";
import { withInstitute } from "./institutes";

/**
 * The provider's own record of an institute (Phase 84, ADR-0095): contact, one-time fee, notes. In the control database;
 * the institute never sees it.
 */
const pi = schema.providerInstitutes;

export const detailsFields = {
  kind: z.enum(PROVIDER_INSTITUTE_KINDS, "Choose a type."),
  contactName: optionalText(120),
  contactPhone: optionalPhone,
  address: optionalText(300),
  joinedOn: optionalDay,
  setupFee: z
    .literal("")
    .transform(() => null)
    .or(
      rupeesField.refine(
        (v) => v >= SETUP_FEE_MIN_PAISE && v <= SETUP_FEE_MAX_PAISE,
        "The one-time fee is 3,000 to 5,000 rupees.",
      ),
    ),
  notes: optionalText(2000),
};

export const detailsSchema = z
  .object({
    ...detailsFields,
    setupPaidOn: optionalPastDay,
    setupReference: optionalText(100),
    trainingDoneOn: optionalPastDay,
  })
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });
    if (v.kind !== "customer" && v.setupFee !== null)
      issue("setupFee", "Only a customer pays the one-time fee.");
    if (v.setupPaidOn && v.setupFee === null)
      issue("setupFee", "Give the fee that was paid.");
    if (v.setupPaidOn && !v.setupReference)
      issue("setupReference", "Give the reference of the payment.");
    if (!v.setupPaidOn && v.setupReference)
      issue("setupPaidOn", "Give the day it was paid.");
  });
export type DetailsInput = z.input<typeof detailsSchema>;
export type InstituteDetails = Omit<
  typeof pi.$inferSelect,
  "id" | "createdAt" | "updatedAt"
>;

const EMPTY: Omit<InstituteDetails, "slug"> = {
  kind: "customer",
  contactName: null,
  contactPhone: null,
  address: null,
  joinedOn: null,
  setupFeePaise: null,
  setupPaidOn: null,
  setupReference: null,
  trainingDoneOn: null,
  notes: null,
};

export async function getInstituteDetails(
  slug: string,
): Promise<InstituteDetails> {
  const [row] = await getControlDb().select().from(pi).where(eq(pi.slug, slug));
  if (!row) return { slug, ...EMPTY };
  const { id: _i, createdAt: _c, updatedAt: _u, ...details } = row;
  void [_i, _c, _u];
  return details;
}

export const listInstituteDetails = () => getControlDb().select().from(pi);

export async function saveInstituteDetails(
  actor: ProviderActor,
  slug: string,
  input: DetailsInput,
): Promise<void> {
  const { setupFee, ...rest } = parseInput(detailsSchema, input);
  const values = { ...rest, setupFeePaise: setupFee };
  // The institute must exist: a wrong slug would make a record nobody finds.
  await withInstitute(slug, async () => {});
  await auditedAction(
    getControlDb(),
    actor,
    {
      action: "details.save",
      instituteSlug: slug,
      // Money and dates only: the log needs no phone number or note.
      details: {
        kind: values.kind,
        setupFeePaise: values.setupFeePaise,
        setupPaidOn: values.setupPaidOn,
        trainingDoneOn: values.trainingDoneOn,
      },
    },
    () => writeDetails(getControlDb(), slug, values),
  );
}

export const writeDetails = (
  control: Database,
  slug: string,
  values: Omit<InstituteDetails, "slug">,
) =>
  control
    .insert(pi)
    .values({ slug, ...values })
    .onConflictDoUpdate({ target: pi.slug, set: values })
    .then(() => {});
