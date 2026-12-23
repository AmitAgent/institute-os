import { parseArgs } from "node:util";
import { sql } from "drizzle-orm";
import { createDb } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import { loadLocalEnv } from "./lib/load-env";

/**
 * How long taking attendance takes, from real use (Phase 67, for the Phase 73 comparison).
 *
 *   npm run attendance:timing -- [--tenant <slug>] [--days 60]
 *
 * For each submitted register in the window: the time from opening it to submitting it, grouped by the number of
 * students marked. Registers left open for more than 30 minutes are counted apart (opened early, submitted later),
 * so they do not distort the median. Counts and minutes only, no names.
 */
async function main() {
  loadLocalEnv();
  const { values } = parseArgs({
    options: { tenant: { type: "string" }, days: { type: "string" } },
  });
  const days = Math.min(Math.max(Number(values.days ?? 60) || 60, 1), 365);
  const env = parseEnv();
  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    const rows = await db.execute<{
      slug: string;
      size_band: string;
      registers: number;
      median_seconds: number | null;
      p90_seconds: number | null;
      left_open: number;
    }>(sql`
      with s as (
        select t.slug, s.id, extract(epoch from s.submitted_at - s.created_at) as seconds,
          (select count(*) from attendance_records r where r.session_id = s.id) as marked
        from attendance_sessions s join tenants t on t.id = s.tenant_id
        where s.status = 'submitted' and s.submitted_at >= now() - make_interval(days => ${days})
          ${values.tenant ? sql`and t.slug = ${values.tenant}` : sql``}
      ), b as (
        select slug, seconds,
          case when marked <= 15 then '1-15' when marked <= 30 then '16-30' when marked <= 45 then '31-45'
            when marked <= 60 then '46-60' else '61+' end as size_band
        from s
      )
      select slug, size_band, count(*)::int as registers,
        round(percentile_cont(0.5) within group (order by seconds) filter (where seconds <= 1800))::int as median_seconds,
        round(percentile_cont(0.9) within group (order by seconds) filter (where seconds <= 1800))::int as p90_seconds,
        count(*) filter (where seconds > 1800)::int as left_open
      from b group by slug, size_band order by slug, min(seconds)`);
    if (!rows.rows.length)
      console.log(`No submitted registers in the last ${days} days.`);
    for (const r of rows.rows)
      console.log(
        `${r.slug.padEnd(28)} ${r.size_band.padEnd(6)} students  ${String(r.registers).padStart(5)} registers  median ${r.median_seconds ?? "—"} s  90% under ${r.p90_seconds ?? "—"} s  left open ${r.left_open}`,
      );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
