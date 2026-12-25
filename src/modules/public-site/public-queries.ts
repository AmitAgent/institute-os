import { and, asc, desc, eq, gte, isNull, or, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { photoPath } from "@/modules/tenancy/photo";
import type {
  PublicAddress,
  PublicAnnouncement,
  PublicBranch,
  PublicPhoto,
  PublicProgram,
  PublicSite,
} from "./types";

/**
 * Reads for the PUBLIC website (Phase 08, ADR-0007). These take only the tenant id the server worked out
 * from the request host, and no person: anyone on the internet may trigger them. They select only the
 * columns that are meant to be public, and only rows that were listed on purpose and are not archived.
 * Nothing here touches students, guardians, staff, fees, sessions or the audit log; a unit test keeps it so.
 */
const addressOf = (row: {
  addressLine: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
}): PublicAddress => ({
  line: row.addressLine,
  city: row.city,
  state: row.state,
  postalCode: row.postalCode,
});

export async function getPublicSite(
  db: Database,
  tenantId: string,
): Promise<PublicSite> {
  const [settings] = await db
    .select({
      intro: schema.tenantSettings.publicIntro,
      about: schema.tenantSettings.publicAbout,
      contactApproved: schema.tenantSettings.publicContactApproved,
      phone: schema.tenantSettings.contactPhone,
      email: schema.tenantSettings.contactEmail,
      addressLine: schema.tenantSettings.addressLine,
      city: schema.tenantSettings.city,
      state: schema.tenantSettings.state,
      postalCode: schema.tenantSettings.postalCode,
    })
    .from(schema.tenantSettings)
    .where(eq(schema.tenantSettings.tenantId, tenantId));

  const programRows = await db
    .select({
      id: schema.programs.id,
      code: schema.programs.code,
      name: schema.programs.name,
      academicModel: schema.programs.academicModel,
      summary: schema.programs.publicSummary,
    })
    .from(schema.programs)
    .where(
      and(
        eq(schema.programs.tenantId, tenantId),
        eq(schema.programs.publicListed, true),
        isNull(schema.programs.archivedAt),
      ),
    )
    .orderBy(asc(schema.programs.name), asc(schema.programs.code));

  const branchRows = await db
    .select({
      id: schema.branches.id,
      code: schema.branches.code,
      name: schema.branches.name,
      addressLine: schema.branches.addressLine,
      city: schema.branches.city,
      state: schema.branches.state,
      postalCode: schema.branches.postalCode,
      contactApproved: schema.branches.publicContactApproved,
      phone: schema.branches.contactPhone,
      email: schema.branches.contactEmail,
    })
    .from(schema.branches)
    .where(
      and(
        eq(schema.branches.tenantId, tenantId),
        eq(schema.branches.publicListed, true),
        isNull(schema.branches.archivedAt),
      ),
    )
    .orderBy(asc(schema.branches.name), asc(schema.branches.code));

  // Only links that are active; both ends are already limited to listed, active rows by the maps below.
  const links = await db
    .select({
      branchId: schema.branchPrograms.branchId,
      programId: schema.branchPrograms.programId,
    })
    .from(schema.branchPrograms)
    .where(
      and(
        eq(schema.branchPrograms.tenantId, tenantId),
        isNull(schema.branchPrograms.archivedAt),
      ),
    );

  const programById = new Map(programRows.map((p) => [p.id, p]));
  const branchById = new Map(branchRows.map((b) => [b.id, b]));

  const programs: PublicProgram[] = programRows.map((p) => ({
    code: p.code,
    name: p.name,
    academicModel: p.academicModel === "coaching" ? "coaching" : "school",
    summary: p.summary,
    branches: links
      .filter((l) => l.programId === p.id && branchById.has(l.branchId))
      .map((l) => branchById.get(l.branchId)!)
      .map((b) => ({ code: b.code, name: b.name })),
  }));

  const branches: PublicBranch[] = branchRows.map((b) => ({
    code: b.code,
    name: b.name,
    address: addressOf(b),
    phone: b.contactApproved ? b.phone : null,
    email: b.contactApproved ? b.email : null,
    programs: links
      .filter((l) => l.branchId === b.id && programById.has(l.programId))
      .map((l) => programById.get(l.programId)!)
      .map((p) => ({ code: p.code, name: p.name })),
  }));

  return {
    intro: settings?.intro ?? null,
    about: settings?.about ?? null,
    contact:
      settings?.contactApproved &&
      (settings.phone ||
        settings.email ||
        settings.addressLine ||
        settings.city)
        ? {
            phone: settings.phone,
            email: settings.email,
            address: addressOf(settings),
          }
        : null,
    programs,
    branches,
  };
}

export const findPublicProgram = (site: PublicSite, code: string) =>
  site.programs.find((p) => p.code === code) ?? null;

export const findPublicBranch = (site: PublicSite, code: string) =>
  site.branches.find((b) => b.code === code) ?? null;

/**
 * Published, unexpired website announcements, newest first (Phase 46, ADR-0053). Only the title, body and date are
 * read. Publishing refused any text naming a student, so nothing here can carry one.
 */
export async function getPublicAnnouncements(
  db: Database,
  tenantId: string,
  limit = 20,
): Promise<PublicAnnouncement[]> {
  const rows = await db
    .select({
      title: schema.publicAnnouncements.title,
      body: schema.publicAnnouncements.body,
      publishedAt: schema.publicAnnouncements.publishedAt,
    })
    .from(schema.publicAnnouncements)
    .where(
      and(
        eq(schema.publicAnnouncements.tenantId, tenantId),
        eq(schema.publicAnnouncements.status, "published"),
        or(
          isNull(schema.publicAnnouncements.expiresOn),
          gte(
            schema.publicAnnouncements.expiresOn,
            sql`(now() at time zone coalesce((select ${schema.tenantSettings.timezone} from ${schema.tenantSettings} where ${schema.tenantSettings.tenantId} = ${tenantId}), 'UTC'))::date`,
          ),
        ),
      ),
    )
    .orderBy(desc(schema.publicAnnouncements.publishedAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, publishedAt: r.publishedAt! }));
}

/** The website's photos, main one first (Phase 82, ADR-0094). Every photo in this table is public. */
export async function getPublicPhotos(
  db: Database,
  tenantId: string,
): Promise<PublicPhoto[]> {
  const wp = schema.websitePhotos;
  const rows = await db
    .select({
      sha256: schema.websitePhotos.sha256,
      description: schema.websitePhotos.description,
    })
    .from(wp)
    .where(eq(wp.tenantId, tenantId))
    .orderBy(asc(wp.position), asc(wp.createdAt));
  return rows.map((r) => ({
    src: photoPath(r.sha256),
    description: r.description,
  }));
}
