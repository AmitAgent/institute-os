import { parseTenantRecord } from "./validators";
import { planTenantLookup, type LookupContext } from "./host";
import type { TenantRecord, TenantRepository, TenantResult } from "./types";

/**
 * Tenant configuration service (README §4). Returns a typed result instead of throwing, so
 * callers decide how each failure is shown. It never returns another tenant's data: lookups are
 * exact matches on domain or slug.
 */
export type TenantService = {
  /** Resolve from a request Host header. */
  getByHost(rawHost: string | null | undefined): Promise<TenantResult>;
  /** Trusted server-side callers only (scripts, jobs). Never call with a browser-supplied value. */
  getBySlug(slug: string): Promise<TenantResult>;
};

export function createTenantService(
  repository: TenantRepository,
  context: LookupContext,
): TenantService {
  async function load(
    fetch: () => Promise<TenantRecord | null>,
  ): Promise<TenantResult> {
    let record: TenantRecord | null;
    try {
      record = await fetch();
    } catch {
      return { ok: false, reason: "unavailable" };
    }
    if (record === null) return { ok: false, reason: "not_found" };

    if (record.settings === null || record.branding === null) {
      return { ok: false, reason: "misconfigured" };
    }
    const parsed = parseTenantRecord(record);
    if (parsed.kind === "invalid")
      return { ok: false, reason: "misconfigured" };
    if (parsed.archived || parsed.config.status !== "active") {
      return { ok: false, reason: "inactive" };
    }
    return { ok: true, config: parsed.config };
  }

  return {
    async getByHost(rawHost) {
      const lookup = planTenantLookup(rawHost, context);
      if (lookup === null) return { ok: false, reason: "not_found" };
      return load(() =>
        lookup.by === "domain"
          ? repository.findByDomain(lookup.domain)
          : repository.findBySlug(lookup.slug),
      );
    },
    getBySlug: (slug) => load(() => repository.findBySlug(slug)),
  };
}
