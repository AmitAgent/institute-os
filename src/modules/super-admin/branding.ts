import { eq } from "drizzle-orm";
import { z } from "zod";
import { getControlDb, schema } from "@/lib/db";
import { writeAuditLog } from "@/modules/audit";
import {
  loadLogo,
  readLogo,
  type LogoFile,
  type LogoProblem,
} from "@/modules/tenancy/logo";
import { auditedAction, type ProviderActor } from "./audit";
import { withInstitute } from "./institutes";

/**
 * An institute's name, tagline, colours and logo, changed by the provider (Phase 81, ADR-0093). Every screen reads the
 * same rows on each request, so a change shows at once on the website, sign-in, staff, parent and student screens.
 */
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `At most ${max} characters.`)
    .transform((v) => v || null);
const color = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Give a colour like #1e3a8a.")
  .transform((v) => v.toLowerCase());

export const brandingSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "The name is needed.")
    .max(120, "At most 120 characters."),
  brandName: optional(80),
  shortName: optional(40),
  tagline: optional(160),
  primaryColor: color,
  accentColor: color,
});
export type BrandingInput = z.input<typeof brandingSchema>;
export type InstituteBranding = z.output<typeof brandingSchema> & {
  slug: string;
  logoPath: string | null;
};

const LOGO_TEXT: Record<LogoProblem, string> = {
  empty: "The file is empty.",
  too_large: "The logo must be at most 200 KB.",
  type: "The logo must be a PNG or JPG image.",
  dimensions: "The logo must be at most 2000 pixels wide and high.",
};

export class BrandingInputError extends Error {
  constructor(readonly fieldErrors: Record<string, string>) {
    super(Object.values(fieldErrors)[0] ?? "Check the fields.");
    this.name = "BrandingInputError";
  }
}

const tb = schema.tenantBranding;
const columns = {
  brandName: tb.brandName,
  shortName: tb.shortName,
  tagline: tb.tagline,
  primaryColor: tb.primaryColor,
  accentColor: tb.accentColor,
  logoPath: tb.logoPath,
};
const DEFAULTS = {
  brandName: null,
  shortName: null,
  tagline: null,
  primaryColor: "#1e3a8a",
  accentColor: "#b45309",
  logoPath: null,
};

export const getInstituteBranding = (
  slug: string,
): Promise<InstituteBranding> =>
  withInstitute(slug, async (db, tenant) => {
    const [row] = await db
      .select(columns)
      .from(tb)
      .where(eq(tb.tenantId, tenant.id));
    return { slug, name: tenant.name, ...(row ?? DEFAULTS) };
  });

export const getInstituteLogo = (slug: string, logoPath: string | null) =>
  withInstitute(slug, (db, tenant) => loadLogo(db, tenant.id, logoPath));

/** `logo`: a new file, "remove", or null to keep the present one. Everything is saved together or not at all. */
export async function saveInstituteBranding(
  actor: ProviderActor,
  slug: string,
  input: BrandingInput,
  logo: Uint8Array | "remove" | null,
): Promise<InstituteBranding> {
  const parsed = brandingSchema.safeParse(input);
  const fieldErrors: Record<string, string> = {};
  if (!parsed.success)
    for (const issue of parsed.error.issues)
      fieldErrors[String(issue.path[0])] ??= issue.message;
  let file: LogoFile | null = null;
  if (logo !== null && logo !== "remove") {
    const read = readLogo(logo);
    if (read.ok) file = read.logo;
    else fieldErrors.logo = LOGO_TEXT[read.reason];
  }
  if (!parsed.success || Object.keys(fieldErrors).length)
    throw new BrandingInputError(fieldErrors);
  const { name, ...brand } = parsed.data;

  return auditedAction(
    getControlDb(),
    actor,
    {
      action: "branding.save",
      instituteSlug: slug,
      details: {
        ...parsed.data,
        logo: file ? file.path : logo === "remove" ? "removed" : "kept",
      },
    },
    () =>
      withInstitute(slug, (db, tenant) =>
        db.transaction(async (tx) => {
          const [before] = await tx
            .select(columns)
            .from(tb)
            .where(eq(tb.tenantId, tenant.id))
            .for("update");
          const logoPath = file
            ? file.path
            : logo === "remove"
              ? null
              : (before?.logoPath ?? null);
          const il = schema.instituteLogos;
          if (file) {
            const values = {
              sha256: file.sha256,
              contentType: file.contentType,
              bytes: file.bytes,
            };
            await tx
              .insert(il)
              .values({ tenantId: tenant.id, ...values })
              .onConflictDoUpdate({ target: il.tenantId, set: values });
          } else if (logo === "remove")
            await tx.delete(il).where(eq(il.tenantId, tenant.id));
          await tx
            .update(schema.tenants)
            .set({ name })
            .where(eq(schema.tenants.id, tenant.id));
          const next = { ...brand, logoPath };
          await tx
            .insert(tb)
            .values({ tenantId: tenant.id, ...next })
            .onConflictDoUpdate({ target: tb.tenantId, set: next });
          await writeAuditLog(tx, {
            tenantId: tenant.id,
            actorUserId: null,
            source: "app",
            action: "branding.changed",
            resourceType: "tenant",
            resourceId: tenant.id,
            previousValues: { name: tenant.name, ...before },
            newValues: { name, ...next },
          });
          return { slug, name, ...next };
        }),
      ),
  );
}
