import { eq } from "drizzle-orm";
import { z } from "zod";
import { getControlDb, schema } from "@/lib/db";
import { THEMES, WELCOME_LINE_MAX } from "@/lib/db/schema";
import { writeAuditLog } from "@/modules/audit";
import {
  loadLogo,
  readLogo,
  type LogoFile,
  type LogoProblem,
} from "@/modules/tenancy/logo";
import {
  loadSignInPhoto,
  readPhoto,
  signInPhotoPath,
  type PhotoFile,
  type PhotoProblem,
} from "@/modules/tenancy/photo";
import { accentIsReadable, primaryIsReadable } from "@/modules/tenancy/theme";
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
  // Checked against WCAG AA (ADR-0102): a colour nobody can read is not saved.
  primaryColor: color.refine(
    primaryIsReadable,
    "This colour is too light: it is used for buttons and links. Choose a darker one.",
  ),
  accentColor: color.refine(
    accentIsReadable,
    "Neither white nor dark text can be read on this colour. Choose a lighter or a darker one.",
  ),
  // Left out: kept as it is.
  theme: z.enum(THEMES, "Choose a theme.").optional(),
  welcomeLine: optional(WELCOME_LINE_MAX).optional(),
});
export type BrandingInput = z.input<typeof brandingSchema>;
export type InstituteBranding = z.output<typeof brandingSchema> & {
  slug: string;
  logoPath: string | null;
  signInPhotoPath: string | null;
};

const LOGO_TEXT: Record<LogoProblem, string> = {
  empty: "The file is empty.",
  too_large: "The logo must be at most 200 KB.",
  type: "The logo must be a PNG or JPG image.",
  dimensions: "The logo must be at most 2000 pixels wide and high.",
};

const PHOTO_TEXT: Record<PhotoProblem, string> = {
  empty: "The file is empty.",
  type: "The photo must be a JPG image.",
  too_large: "The photo must be at most 400 KB.",
  dimensions: "The photo must be at most 2400 pixels wide and high.",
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
  theme: tb.theme,
  welcomeLine: tb.welcomeLine,
  signInPhotoPath: tb.signInPhotoPath,
};
const DEFAULTS = {
  brandName: null,
  shortName: null,
  tagline: null,
  primaryColor: "#1e3a8a",
  accentColor: "#b45309",
  logoPath: null,
  theme: "modern" as const,
  welcomeLine: null,
  signInPhotoPath: null,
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

export const getInstituteSignInPhoto = (slug: string) =>
  withInstitute(slug, async (db, tenant) => {
    const [row] = await db
      .select({ path: tb.signInPhotoPath })
      .from(tb)
      .where(eq(tb.tenantId, tenant.id));
    return row?.path
      ? loadSignInPhoto(db, tenant.id, row.path.split("/").pop()!)
      : null;
  });

/** `agreed`: the institute confirmed that everyone in a new photo agreed to it being public. */
export type SignInPhotoChange =
  { file: Uint8Array; agreed: boolean } | "remove" | null;

/** `logo`: a new file, "remove", or null to keep the present one. Everything is saved together or not at all. */
export async function saveInstituteBranding(
  actor: ProviderActor,
  slug: string,
  input: BrandingInput,
  logo: Uint8Array | "remove" | null,
  signInPhoto: SignInPhotoChange = null,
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
  let photo: PhotoFile | null = null;
  if (signInPhoto !== null && signInPhoto !== "remove") {
    const read = readPhoto(signInPhoto.file);
    if (!read.ok) fieldErrors.signInPhoto = PHOTO_TEXT[read.reason];
    else if (!signInPhoto.agreed)
      fieldErrors.signInPhoto =
        "Tick the box: a photo may be shown only when everyone in it agreed.";
    else photo = read.photo;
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
        signInPhoto: photo
          ? signInPhotoPath(photo.sha256)
          : signInPhoto === "remove"
            ? "removed"
            : "kept",
        ...(photo ? { everyoneAgreed: true } : {}),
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
          const sp = schema.instituteSignInPhotos;
          if (photo)
            await tx
              .insert(sp)
              .values({ tenantId: tenant.id, ...photo })
              .onConflictDoUpdate({ target: sp.tenantId, set: photo });
          else if (signInPhoto === "remove")
            await tx.delete(sp).where(eq(sp.tenantId, tenant.id));
          await tx
            .update(schema.tenants)
            .set({ name })
            .where(eq(schema.tenants.id, tenant.id));
          const next = {
            ...brand,
            logoPath,
            theme: brand.theme ?? before?.theme ?? DEFAULTS.theme,
            welcomeLine:
              brand.welcomeLine === undefined
                ? (before?.welcomeLine ?? null)
                : brand.welcomeLine,
            signInPhotoPath: photo
              ? signInPhotoPath(photo.sha256)
              : signInPhoto === "remove"
                ? null
                : (before?.signInPhotoPath ?? null),
          };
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
