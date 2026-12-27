import { sql, type SQL } from "drizzle-orm";
import type { PromoSourceIds } from "@/lib/db/schema/carryon-promo";
import type { DbExecutor } from "@/modules/audit";

/**
 * The one rule for children in promotional videos (ADR-0101): a student counts only while a guardian whose link is
 * verified and not revoked has agreed to it. `student` is a column or a value holding the student's id.
 */
export const guardianAgrees = (tenantId: string, student: SQL) => sql`exists (
  select 1 from student_guardians sg
  where sg.tenant_id = ${tenantId} and sg.student_id = ${student}
    and sg.verification_status = 'verified' and sg.access_status = 'active' and sg.may_appear_in_promos)`;

/** Today in the institute's time zone. */
export const instituteToday = (tenantId: string) =>
  sql`(now() at time zone (select timezone from tenant_settings where tenant_id = ${tenantId}))::date`;

/** `p` is promo_photos: not removed, and every child named in it is agreed. */
export const photoUsable = (tenantId: string) => sql`p.removed_at is null
  and (not p.shows_children or exists (
    select 1 from promo_photo_students any_ps where any_ps.tenant_id = p.tenant_id and any_ps.photo_id = p.id))
  and not exists (
    select 1 from promo_photo_students ps
    where ps.tenant_id = p.tenant_id and ps.photo_id = p.id
      and not ${guardianAgrees(tenantId, sql`ps.student_id`)})`;

/** `o` is promo_openings: not removed, not over, and its program and branch are still on the public website. */
export const openingUsable = (tenantId: string) => sql`o.removed_at is null
  and o.closes_on >= ${instituteToday(tenantId)}
  and exists (select 1 from programs pr where pr.tenant_id = o.tenant_id and pr.id = o.program_id
    and pr.public_listed and pr.archived_at is null)
  and exists (select 1 from branches b where b.tenant_id = o.tenant_id and b.id = o.branch_id
    and b.public_listed and b.archived_at is null)
  and (o.batch_id is null or exists (select 1 from coaching_batches cb where cb.tenant_id = o.tenant_id
    and cb.id = o.batch_id and cb.archived_at is null))`;

const idList = (ids: string[]) =>
  sql`(${sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )})`;

/** Is every source of a Short still allowed right now? An unknown id is not. */
export async function stillAllowed(
  db: DbExecutor,
  tenantId: string,
  sources: PromoSourceIds,
): Promise<boolean> {
  const checks: [string[], SQL][] = [
    [
      sources.photos,
      sql`promo_photos p where p.tenant_id = ${tenantId} and ${photoUsable(tenantId)} and p.id`,
    ],
    [
      sources.openings,
      sql`promo_openings o where o.tenant_id = ${tenantId} and ${openingUsable(tenantId)} and o.id`,
    ],
    [
      sources.fees,
      sql`promo_fee_highlights f where f.tenant_id = ${tenantId} and f.removed_at is null and f.is_public and f.id`,
    ],
    [
      sources.toppers,
      sql`promo_toppers t where t.tenant_id = ${tenantId} and t.removed_at is null
        and ${guardianAgrees(tenantId, sql`t.student_id`)} and t.id`,
    ],
  ];
  for (const [given, from] of checks) {
    const ids = [...new Set(given)];
    if (!ids.length) continue;
    const result = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from ${from} in ${idList(ids)}`,
    );
    if (result.rows[0]!.n !== ids.length) return false;
  }
  return true;
}

/**
 * Does the text hold the full name (two words or more) of a student who is not one of these toppers? The rule of the
 * public website (ADR-0053). The institute's and programs' own names are taken out first: "Ram Kumar Classes" may
 * teach a Ram Kumar.
 */
export async function namesStudent(
  db: DbExecutor,
  tenantId: string,
  text: string,
  toppers: string[],
): Promise<boolean> {
  const own = await db.execute<{ name: string }>(sql`
    select name from tenants where id = ${tenantId}
    union select brand_name from tenant_branding where tenant_id = ${tenantId} and brand_name is not null
    union select name from programs where tenant_id = ${tenantId}`);
  const tidy = (value: string) =>
    value.toLowerCase().replace(/\s+/g, " ").trim();
  let rest = tidy(text);
  for (const { name } of own.rows)
    if (tidy(name)) rest = rest.split(tidy(name)).join(" | ");
  const except = toppers.length
    ? sql`and s.id not in (select student_id from promo_toppers where tenant_id = ${tenantId} and id in ${idList(toppers)})`
    : sql``;
  const result = await db.execute<{ found: boolean }>(sql`
    select exists (
      select 1 from students s
      where s.tenant_id = ${tenantId} ${except}
        and position(' ' in btrim(s.full_name)) > 0
        and strpos(${rest}, lower(regexp_replace(btrim(s.full_name), '\\s+', ' ', 'g'))) > 0
    ) as found`);
  return result.rows[0]!.found;
}
