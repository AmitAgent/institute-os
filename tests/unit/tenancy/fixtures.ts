import type { TenantRecord, TenantRepository } from "@/modules/tenancy";

/** Synthetic tenants for tests. Names and colours are deliberately different. */
export function record(
  over: Partial<{
    tenant: Partial<TenantRecord["tenant"]>;
    settings: Record<string, unknown> | null;
    branding: Record<string, unknown> | null;
  }> = {},
): TenantRecord {
  return {
    tenant: {
      id: "11111111-1111-4111-8111-111111111111",
      slug: "alpha-institute",
      name: "Alpha Test Institute",
      status: "active",
      primaryDomain: "alpha.example",
      archivedAt: null,
      ...over.tenant,
    },
    settings:
      over.settings === undefined
        ? {
            defaultLanguage: "en",
            timezone: "Asia/Kolkata",
            currencyCode: "INR",
            contactPhone: null,
            contactEmail: null,
            addressLine: null,
            city: null,
            state: null,
            postalCode: null,
            countryCode: "IN",
            publicContactApproved: false,
          }
        : over.settings,
    branding:
      over.branding === undefined
        ? {
            brandName: null,
            shortName: "Alpha",
            tagline: "Alpha tagline",
            logoPath: "/tenants/alpha/logo.png",
            primaryColor: "#112233",
            accentColor: "#ddaa00",
          }
        : over.branding,
  };
}

export const BETA = record({
  tenant: {
    id: "22222222-2222-4222-8222-222222222222",
    slug: "beta-institute",
    name: "Beta Test Institute",
    primaryDomain: "beta.example",
  },
  branding: {
    brandName: "Beta Brand",
    shortName: "Beta",
    tagline: "Beta tagline",
    logoPath: "/tenants/beta/logo.png",
    primaryColor: "#aa0000",
    accentColor: "#00aa00",
  },
});

export function fakeRepository(records: TenantRecord[]): TenantRepository {
  return {
    findByDomain: async (d) =>
      records.find((r) => r.tenant.primaryDomain === d) ?? null,
    findBySlug: async (s) => records.find((r) => r.tenant.slug === s) ?? null,
  };
}
