import { eq, sql } from "drizzle-orm";
import { createDb } from "../src/lib/db";
import { assertSafeDatabaseOperation } from "../src/lib/db/safety";
import {
  appMeta,
  tenantBranding,
  tenantSettings,
  tenants,
} from "../src/lib/db/schema";
import { parseEnv } from "../src/lib/env";
import { ensureRoleTemplates } from "../src/modules/identity-access/role-sync";
import { DEV_TENANT } from "./lib/dev-tenant";
import { loadLocalEnv } from "./lib/load-env";

/**
 * Synthetic development seed. Idempotent: running it twice leaves the same rows.
 * Seeds bookkeeping markers (Phase 03) and the development tenant (Phase 04). Later phases add
 * synthetic students etc. here, using obviously fake data.
 * NEVER put real student, parent, staff or payment data in a seed.
 */
export const SEED_ROWS = [
  { key: "seed.dataset", value: "synthetic-baseline-v1" },
  { key: "seed.data_classification", value: "synthetic-only" },
] as const;

async function main() {
  loadLocalEnv();
  const env = parseEnv();
  assertSafeDatabaseOperation({
    operation: "seed",
    appEnv: env.APP_ENV,
    nodeEnv: env.NODE_ENV,
    databaseUrl: env.DATABASE_URL,
    allowNonLocal: env.SEED_ALLOW_NON_LOCAL,
  });

  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    await db.transaction(async (tx) => {
      // Tenant first: settings and branding reference it by id. Each upsert skips no-op updates so
      // repeated seeding leaves updated_at untouched.
      const [tenant] = await tx
        .insert(tenants)
        .values(DEV_TENANT.tenant)
        .onConflictDoUpdate({
          target: tenants.slug,
          set: {
            name: sql`excluded.name`,
            status: sql`excluded.status`,
            primaryDomain: sql`excluded.primary_domain`,
          },
          setWhere: sql`(${tenants.name}, ${tenants.status}, ${tenants.primaryDomain}) is distinct from (excluded.name, excluded.status, excluded.primary_domain)`,
        })
        .returning({ id: tenants.id });
      const tenantId =
        tenant?.id ??
        (
          await tx
            .select({ id: tenants.id })
            .from(tenants)
            .where(eq(tenants.slug, DEV_TENANT.tenant.slug))
        )[0]!.id;

      await tx
        .insert(tenantSettings)
        .values({ tenantId, ...DEV_TENANT.settings })
        .onConflictDoUpdate({
          target: tenantSettings.tenantId,
          set: {
            defaultLanguage: sql`excluded.default_language`,
            timezone: sql`excluded.timezone`,
            currencyCode: sql`excluded.currency_code`,
            countryCode: sql`excluded.country_code`,
          },
          setWhere: sql`(${tenantSettings.defaultLanguage}, ${tenantSettings.timezone}, ${tenantSettings.currencyCode}, ${tenantSettings.countryCode}) is distinct from (excluded.default_language, excluded.timezone, excluded.currency_code, excluded.country_code)`,
        });

      await tx
        .insert(tenantBranding)
        .values({ tenantId, ...DEV_TENANT.branding })
        .onConflictDoUpdate({
          target: tenantBranding.tenantId,
          set: {
            brandName: sql`excluded.brand_name`,
            shortName: sql`excluded.short_name`,
            tagline: sql`excluded.tagline`,
            logoPath: sql`excluded.logo_path`,
            primaryColor: sql`excluded.primary_color`,
            accentColor: sql`excluded.accent_color`,
          },
          setWhere: sql`(${tenantBranding.brandName}, ${tenantBranding.shortName}, ${tenantBranding.tagline}, ${tenantBranding.logoPath}, ${tenantBranding.primaryColor}, ${tenantBranding.accentColor}) is distinct from (excluded.brand_name, excluded.short_name, excluded.tagline, excluded.logo_path, excluded.primary_color, excluded.accent_color)`,
        });

      for (const row of SEED_ROWS) {
        await tx
          .insert(appMeta)
          .values(row)
          .onConflictDoUpdate({
            target: appMeta.key,
            set: { value: sql`excluded.value` },
            // Skip no-op updates so repeated seeding does not touch updated_at.
            setWhere: sql`${appMeta.value} is distinct from excluded.value`,
          });
      }
    });
    // The tenant row now exists, so give it its role templates (idempotent).
    const [seeded] = await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, DEV_TENANT.tenant.slug));
    if (seeded) await ensureRoleTemplates(db, seeded.id);
    console.log(
      `Seeded ${SEED_ROWS.length} bookkeeping rows and tenant "${DEV_TENANT.tenant.slug}" (idempotent).`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
