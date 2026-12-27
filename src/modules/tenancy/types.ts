import type {
  SupportedLanguage,
  TenantStatus,
  Theme,
  WebsiteTemplate,
} from "@/lib/db/schema";

/** Everything the UI may know about a tenant. Plain, serialisable data only. */
export type TenantConfig = {
  id: string;
  slug: string;
  /** Official institute name. */
  name: string;
  status: TenantStatus;
  domain: string | null;
  settings: {
    defaultLanguage: SupportedLanguage;
    timezone: string;
    currencyCode: string;
    contactPhone: string | null;
    contactEmail: string | null;
    addressLine: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
    countryCode: string;
    /** The owner approved showing the contact details on the public website (Phase 08). */
    publicContactApproved: boolean;
  };
  branding: {
    brandName: string | null;
    shortName: string | null;
    tagline: string | null;
    logoPath: string | null;
    primaryColor: string;
    accentColor: string;
    /** How the public website looks (Phase 82). */
    websiteTemplate: WebsiteTemplate;
    /** How the signed-in screens look (Phase 93). */
    theme: Theme;
    welcomeLine: string | null;
    signInPhotoPath: string | null;
  };
};

/** Raw joined rows as the repository returns them (before validation). */
export type TenantRecord = {
  tenant: {
    id: string;
    slug: string;
    name: string;
    status: string;
    primaryDomain: string | null;
    archivedAt: Date | null;
  };
  settings: Record<string, unknown> | null;
  branding: Record<string, unknown> | null;
};

export type TenantRepository = {
  findByDomain(domain: string): Promise<TenantRecord | null>;
  findBySlug(slug: string): Promise<TenantRecord | null>;
};

export type TenantFailureReason =
  /** No tenant for this host/slug. Callers answer with a plain not-found. */
  | "not_found"
  /** Tenant exists but is suspended or archived. Treated like not_found for visitors. */
  | "inactive"
  /** Tenant row exists but settings/branding are missing or invalid. An operator problem. */
  | "misconfigured"
  /** Database or environment problem. Never reveals details to visitors. */
  | "unavailable";

export type TenantResult =
  | { ok: true; config: TenantConfig }
  | { ok: false; reason: TenantFailureReason };
