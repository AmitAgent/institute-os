import { eq, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { DbExecutor } from "@/modules/audit";
import type { PromoFacts, PromoPorts } from "@/modules/ai-carryon";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { getPublicSite } from "@/modules/public-site/public-queries";
import { loadLogo, readLogo } from "@/modules/tenancy/logo";
import { shippedLogo } from "@/modules/tenancy/shipped-logo";
import {
  guardianAgrees,
  namesStudent,
  openingUsable,
  photoUsable,
  stillAllowed,
} from "./allowed";

/** What the institute already shows the public, plus what the owner added for promos. Nothing else is read. */
async function facts(db: DbExecutor, tenantId: string): Promise<PromoFacts> {
  const [institute] = await db
    .select({
      name: schema.tenants.name,
      brandName: schema.tenantBranding.brandName,
      tagline: schema.tenantBranding.tagline,
    })
    .from(schema.tenants)
    .leftJoin(
      schema.tenantBranding,
      eq(schema.tenantBranding.tenantId, schema.tenants.id),
    )
    .where(eq(schema.tenants.id, tenantId));
  const site = await getPublicSite(db as Database, tenantId);
  const openings = await db.execute<PromoFacts["openings"][number]>(sql`
    select o.id, pr.name as program, b.name as branch, cb.name as batch,
      o.opens_on::text as "opensOn", o.closes_on::text as "closesOn", o.starts_on::text as "startsOn"
    from promo_openings o
    join programs pr on pr.tenant_id = o.tenant_id and pr.id = o.program_id
    join branches b on b.tenant_id = o.tenant_id and b.id = o.branch_id
    left join coaching_batches cb on cb.tenant_id = o.tenant_id and cb.id = o.batch_id
    where o.tenant_id = ${tenantId} and ${openingUsable(tenantId)}
    order by o.closes_on, o.id limit 10`);
  const fees = await db.execute<PromoFacts["fees"][number]>(sql`
    select id, text from promo_fee_highlights
    where tenant_id = ${tenantId} and removed_at is null and is_public order by created_at desc, id limit 10`);
  const photos = await db.execute<PromoFacts["photos"][number]>(sql`
    select p.id, p.subject, p.description from promo_photos p
    where p.tenant_id = ${tenantId} and ${photoUsable(tenantId)} order by p.created_at, p.id limit 200`);
  const toppers = await db.execute<PromoFacts["toppers"][number]>(sql`
    select t.id, s.full_name as name, t.achievement,
      (select p.id from promo_photos p
        join promo_photo_students mine on mine.tenant_id = p.tenant_id and mine.photo_id = p.id
        where p.tenant_id = t.tenant_id and mine.student_id = t.student_id and ${photoUsable(tenantId)}
        order by p.created_at desc limit 1) as "photoId"
    from promo_toppers t join students s on s.tenant_id = t.tenant_id and s.id = t.student_id
    where t.tenant_id = ${tenantId} and t.removed_at is null and ${guardianAgrees(tenantId, sql`t.student_id`)}
    order by t.created_at, t.id limit 100`);
  return {
    institute: {
      name: institute!.brandName ?? institute!.name,
      tagline: institute!.tagline,
      city: site.contact?.address.city ?? null,
      phone: site.contact?.phone ?? null,
    },
    programs: site.programs.slice(0, 12).map((p) => ({
      name: p.name,
      summary: p.summary?.slice(0, 300) ?? null,
    })),
    openings: openings.rows,
    fees: fees.rows,
    photos: photos.rows,
    toppers: toppers.rows,
  };
}

/** The uploaded logo, or the one that ships with the app. An unreadable file means no logo, never a failed video. */
async function logoOf(
  db: DbExecutor,
  tenantId: string,
  logoPath: string | null,
) {
  const uploaded = await loadLogo(db, tenantId, logoPath);
  if (uploaded) return uploaded;
  const shipped = readLogo(shippedLogo(logoPath) ?? new Uint8Array());
  return shipped.ok ? shipped.logo : null;
}

async function look(db: DbExecutor, tenantId: string, photoIds: string[]) {
  const tb = schema.tenantBranding;
  const [branding] = await db
    .select({
      name: schema.tenants.name,
      brandName: tb.brandName,
      primaryColor: tb.primaryColor,
      accentColor: tb.accentColor,
      logoPath: tb.logoPath,
    })
    .from(schema.tenants)
    .leftJoin(tb, eq(tb.tenantId, schema.tenants.id))
    .where(eq(schema.tenants.id, tenantId));
  const keys = await db.execute<{ id: string; key: string }>(sql`
    select p.id, p.storage_key as key from promo_photos p
    where p.tenant_id = ${tenantId} and ${photoUsable(tenantId)}`);
  return {
    name: branding!.brandName ?? branding!.name,
    primaryColor: branding?.primaryColor ?? "#1e3a8a",
    accentColor: branding?.accentColor ?? "#b45309",
    logo: await logoOf(db, tenantId, branding?.logoPath ?? null),
    photoKeys: new Map(
      keys.rows
        .filter((r) => photoIds.includes(r.id))
        .map((r) => [r.id, r.key] as const),
    ),
  };
}

/** What CarryON's promo Shorts may know and must ask (ADR-0101). The direction is ERP → CarryON, never back. */
export const promoPorts: PromoPorts = {
  enabled: (db, tenantId) =>
    isFeatureEnabled(db, tenantId, "carryon.promo_shorts"),
  facts,
  stillAllowed,
  namesStudent,
  look,
};
