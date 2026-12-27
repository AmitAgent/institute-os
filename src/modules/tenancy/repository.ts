import { eq } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { tenantBranding, tenantSettings, tenants } from "@/lib/db/schema";
import type { TenantRecord, TenantRepository } from "./types";

/**
 * Drizzle turns a left-joined nested object into `null` when its FIRST selected column is null
 * (not only when every column is). Each joined object therefore starts with its non-null primary
 * key, so a row that exists but has empty optional columns (no brand name, no phone) is never
 * mistaken for a missing row. The id is dropped again here; it is not part of the config.
 */
function withoutId<T extends { id: string }>(
  value: T | null,
): Omit<T, "id"> | null {
  if (value === null) return null;
  const copy: Partial<T> = { ...value };
  delete copy.id;
  return copy as Omit<T, "id">;
}

/** Drizzle implementation. Reads only; Phase 04 has no tenant write path in the app. */
export function createDrizzleTenantRepository(db: Database): TenantRepository {
  async function find(
    where: ReturnType<typeof eq>,
  ): Promise<TenantRecord | null> {
    const rows = await db
      .select({
        tenant: {
          id: tenants.id,
          slug: tenants.slug,
          name: tenants.name,
          status: tenants.status,
          primaryDomain: tenants.primaryDomain,
          archivedAt: tenants.archivedAt,
        },
        settings: {
          // `id` must stay first in each joined object, see withoutId() below.
          id: tenantSettings.id,
          defaultLanguage: tenantSettings.defaultLanguage,
          timezone: tenantSettings.timezone,
          currencyCode: tenantSettings.currencyCode,
          contactPhone: tenantSettings.contactPhone,
          contactEmail: tenantSettings.contactEmail,
          addressLine: tenantSettings.addressLine,
          city: tenantSettings.city,
          state: tenantSettings.state,
          postalCode: tenantSettings.postalCode,
          countryCode: tenantSettings.countryCode,
          publicContactApproved: tenantSettings.publicContactApproved,
        },
        branding: {
          id: tenantBranding.id,
          brandName: tenantBranding.brandName,
          shortName: tenantBranding.shortName,
          tagline: tenantBranding.tagline,
          logoPath: tenantBranding.logoPath,
          primaryColor: tenantBranding.primaryColor,
          accentColor: tenantBranding.accentColor,
          websiteTemplate: tenantBranding.websiteTemplate,
          theme: tenantBranding.theme,
          welcomeLine: tenantBranding.welcomeLine,
          signInPhotoPath: tenantBranding.signInPhotoPath,
        },
      })
      .from(tenants)
      // Joined on tenant_id so one tenant's row can never carry another tenant's settings.
      .leftJoin(tenantSettings, eq(tenantSettings.tenantId, tenants.id))
      .leftJoin(tenantBranding, eq(tenantBranding.tenantId, tenants.id))
      .where(where)
      .limit(1);

    const row = rows[0];
    if (!row) return null;
    return {
      tenant: row.tenant,
      settings: withoutId(row.settings),
      branding: withoutId(row.branding),
    };
  }

  return {
    findByDomain: (domain) => find(eq(tenants.primaryDomain, domain)),
    findBySlug: (slug) => find(eq(tenants.slug, slug)),
  };
}
