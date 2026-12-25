import { and, asc, eq, sql } from "drizzle-orm";
import { getControlDb, schema, type Database } from "@/lib/db";
import {
  WEBSITE_PHOTO_LIMIT,
  WEBSITE_TEMPLATES,
  type WebsiteTemplate,
} from "@/lib/db/schema";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import {
  getPublicAnnouncements,
  getPublicPhotos,
  getPublicSite,
} from "@/modules/public-site/public-queries";
import {
  loadPhoto,
  readPhoto,
  type PhotoProblem,
} from "@/modules/tenancy/photo";
import { createDrizzleTenantRepository } from "@/modules/tenancy/repository";
import { parseTenantRecord } from "@/modules/tenancy/validators";
import { auditedAction, type ProviderActor } from "./audit";
import { withInstitute, type InstituteTenant } from "./institutes";

/**
 * An institute's website template and photos, changed by the provider (Phase 82, ADR-0094). What the website says stays
 * with the institute (ADR-0007); this reads only what is already public.
 */
export class WebsiteInputError extends Error {
  constructor(
    message: string,
    readonly field: "template" | "photo" | "description" | "agreed" | null,
  ) {
    super(message);
    this.name = "WebsiteInputError";
  }
}

const PHOTO_TEXT: Record<PhotoProblem, string> = {
  empty: "Choose a photo.",
  type: "The photo must be a JPG image.",
  too_large: "The photo must be at most 400 KB.",
  dimensions: "The photo must be at most 2400 pixels wide and high.",
};

const wp = schema.websitePhotos;
const tb = schema.tenantBranding;

export type InstitutePhoto = { id: string; file: string; description: string };

export const getInstituteWebsite = (slug: string) =>
  withInstitute(slug, async (db, tenant) => {
    const [branding] = await db
      .select({ template: tb.websiteTemplate })
      .from(tb)
      .where(eq(tb.tenantId, tenant.id));
    const rows = await db
      .select({
        id: wp.id,
        sha256: wp.sha256,
        description: wp.description,
      })
      .from(wp)
      .where(eq(wp.tenantId, tenant.id))
      .orderBy(asc(wp.position), asc(wp.createdAt));
    return {
      slug,
      name: tenant.name,
      template: branding?.template ?? ("school" as WebsiteTemplate),
      photos: rows.map((r): InstitutePhoto => ({
        id: r.id,
        file: `${r.sha256}.jpg`,
        description: r.description,
      })),
    };
  });

export const getInstitutePhoto = (slug: string, file: string) =>
  withInstitute(slug, (db, tenant) => loadPhoto(db, tenant.id, file));

/** The institute's first page as a visitor sees it, for the preview. Null when its settings are incomplete. */
export const getWebsitePreview = (slug: string) =>
  withInstitute(slug, async (db, tenant) => {
    const record = await createDrizzleTenantRepository(db).findBySlug(slug);
    const parsed = record && parseTenantRecord(record);
    if (!parsed || parsed.kind !== "ok") return null;
    return {
      tenant: parsed.config,
      site: await getPublicSite(db, tenant.id),
      announcements: await getPublicAnnouncements(db, tenant.id),
      photos: await getPublicPhotos(db, tenant.id),
    };
  });

/** One change to the website, in one transaction, in both audit logs. */
const change = <T>(
  actor: ProviderActor,
  slug: string,
  action: string,
  details: Record<string, unknown>,
  work: (tx: DbTransaction, tenant: InstituteTenant) => Promise<T>,
) =>
  auditedAction(
    getControlDb(),
    actor,
    { action, instituteSlug: slug, details },
    () =>
      withInstitute(slug, (db: Database, tenant) =>
        db.transaction(async (tx) => {
          // One change at a time per institute: the photo limit and order depend on the other rows.
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext('website:' || ${tenant.id}))`,
          );
          const result = await work(tx, tenant);
          await writeAuditLog(tx, {
            tenantId: tenant.id,
            actorUserId: null,
            source: "app",
            action,
            resourceType: "tenant",
            resourceId: tenant.id,
            newValues: details,
          });
          return result;
        }),
      ),
  );

export async function saveWebsiteTemplate(
  actor: ProviderActor,
  slug: string,
  template: string,
): Promise<void> {
  const chosen = WEBSITE_TEMPLATES.find((t) => t === template);
  if (!chosen) throw new WebsiteInputError("Choose a template.", "template");
  await change(
    actor,
    slug,
    "website.template",
    { template: chosen },
    async (tx, tenant) => {
      await tx
        .insert(tb)
        .values({ tenantId: tenant.id, websiteTemplate: chosen })
        .onConflictDoUpdate({
          target: tb.tenantId,
          set: { websiteTemplate: chosen },
        });
    },
  );
}

export async function addWebsitePhoto(
  actor: ProviderActor,
  slug: string,
  input: { file: Uint8Array; description: string; agreed: boolean },
): Promise<void> {
  const description = input.description.trim();
  if (!description || description.length > 120)
    throw new WebsiteInputError(
      "Say what the photo shows, in at most 120 characters.",
      "description",
    );
  const read = readPhoto(input.file);
  if (!read.ok) throw new WebsiteInputError(PHOTO_TEXT[read.reason], "photo");
  if (!input.agreed)
    throw new WebsiteInputError(
      "Tick the box: a photo may go on the website only when everyone in it agreed.",
      "agreed",
    );
  const { bytes, sha256 } = read.photo;
  await change(
    actor,
    slug,
    "website.photo_added",
    { photo: sha256, description, agreed: true },
    async (tx, tenant) => {
      const rows = await tx
        .select({ sha256: wp.sha256, position: wp.position })
        .from(wp)
        .where(eq(wp.tenantId, tenant.id));
      if (rows.some((r) => r.sha256 === sha256))
        throw new WebsiteInputError("This photo is already there.", "photo");
      if (rows.length >= WEBSITE_PHOTO_LIMIT)
        throw new WebsiteInputError(
          `At most ${WEBSITE_PHOTO_LIMIT} photos. Remove one first.`,
          "photo",
        );
      await tx.insert(wp).values({
        tenantId: tenant.id,
        sha256,
        bytes,
        description,
        position: Math.max(0, ...rows.map((r) => r.position)) + 1,
      });
    },
  );
}

const gone = () =>
  new WebsiteInputError("This photo is no longer there.", null);

export const removeWebsitePhoto = (
  actor: ProviderActor,
  slug: string,
  photoId: string,
): Promise<void> =>
  change(
    actor,
    slug,
    "website.photo_removed",
    { photoId },
    async (tx, tenant) => {
      const rows = await tx
        .delete(wp)
        .where(and(eq(wp.tenantId, tenant.id), eq(wp.id, photoId)))
        .returning({ id: wp.id });
      if (!rows.length) throw gone();
    },
  );

/** Puts a photo first: it becomes the large one. */
export const makeMainPhoto = (
  actor: ProviderActor,
  slug: string,
  photoId: string,
): Promise<void> =>
  change(actor, slug, "website.photo_main", { photoId }, async (tx, tenant) => {
    const rows = await tx
      .update(wp)
      .set({
        position: sql`(select min(p.position) - 1 from website_photos p where p.tenant_id = ${tenant.id})`,
      })
      .where(and(eq(wp.tenantId, tenant.id), eq(wp.id, photoId)))
      .returning({ id: wp.id });
    if (!rows.length) throw gone();
  });
