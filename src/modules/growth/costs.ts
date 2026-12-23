import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import {
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";

/**
 * Running costs (Phase 66, ADR-0071): what the institute's AI use cost each month against the caps the owner set,
 * and how many WhatsApp and email messages and online payments there were. WhatsApp and the payment gateway bill
 * the institute directly, so they are shown as counts, "paid separately", next to the maintenance charge
 * (ADR-0062). Owner only (`maintenance.view`). Months are the institute's calendar months.
 */
export type CostMonth = {
  /** YYYY-MM */
  month: string;
  educationAiMicroUsd: number;
  educationAiCalls: number;
  educationAiBlocked: number;
  assistantMicroUsd: number;
  assistantCalls: number;
  assistantBlocked: number;
  whatsappSent: number;
  emailSent: number;
  onlinePayments: number;
};

export type RunningCosts = {
  educationCapMicroUsd: number | null;
  assistantCapMicroUsd: number | null;
  months: CostMonth[];
};

export const COST_MONTHS = 6;

function monthsQuery(tenantFilter: ReturnType<typeof sql>, months: number) {
  return sql`
    with tz as (
      select s.tenant_id, s.timezone from tenant_settings s where ${tenantFilter}
    ), m as (
      select tz.tenant_id, tz.timezone,
        generate_series(
          date_trunc('month', now() at time zone tz.timezone) - make_interval(months => ${months - 1}),
          date_trunc('month', now() at time zone tz.timezone),
          interval '1 month') as starts
      from tz
    )
    select m.tenant_id, to_char(m.starts, 'YYYY-MM') as month,
      coalesce((select sum(u.cost_micro_usd) from education_ai_usage u where u.tenant_id = m.tenant_id
        and u.created_at >= m.starts at time zone m.timezone and u.created_at < (m.starts + interval '1 month') at time zone m.timezone), 0)::bigint as edu_cost,
      (select count(*) from education_ai_usage u where u.tenant_id = m.tenant_id and u.status = 'succeeded'
        and u.created_at >= m.starts at time zone m.timezone and u.created_at < (m.starts + interval '1 month') at time zone m.timezone)::int as edu_calls,
      (select count(*) from education_ai_usage u where u.tenant_id = m.tenant_id and u.status = 'blocked'
        and u.created_at >= m.starts at time zone m.timezone and u.created_at < (m.starts + interval '1 month') at time zone m.timezone)::int as edu_blocked,
      coalesce((select sum(u.cost_micro_usd) from assistant_usage u where u.tenant_id = m.tenant_id
        and u.created_at >= m.starts at time zone m.timezone and u.created_at < (m.starts + interval '1 month') at time zone m.timezone), 0)::bigint as asst_cost,
      (select count(*) from assistant_usage u where u.tenant_id = m.tenant_id and u.status = 'succeeded'
        and u.created_at >= m.starts at time zone m.timezone and u.created_at < (m.starts + interval '1 month') at time zone m.timezone)::int as asst_calls,
      (select count(*) from assistant_usage u where u.tenant_id = m.tenant_id and u.status = 'blocked'
        and u.created_at >= m.starts at time zone m.timezone and u.created_at < (m.starts + interval '1 month') at time zone m.timezone)::int as asst_blocked,
      (select count(*) from notification_jobs j where j.tenant_id = m.tenant_id and j.status = 'succeeded' and j.channel = 'whatsapp'
        and j.finished_at >= m.starts at time zone m.timezone and j.finished_at < (m.starts + interval '1 month') at time zone m.timezone)::int as whatsapp,
      (select count(*) from notification_jobs j where j.tenant_id = m.tenant_id and j.status = 'succeeded' and j.channel = 'email'
        and j.finished_at >= m.starts at time zone m.timezone and j.finished_at < (m.starts + interval '1 month') at time zone m.timezone)::int as email,
      (select count(*) from payment_intents p where p.tenant_id = m.tenant_id and p.status = 'paid'
        and p.paid_at >= m.starts at time zone m.timezone and p.paid_at < (m.starts + interval '1 month') at time zone m.timezone)::int as payments
    from m order by m.tenant_id, m.starts desc`;
}

type MonthRow = {
  tenant_id: string;
  month: string;
  edu_cost: string | number;
  edu_calls: number;
  edu_blocked: number;
  asst_cost: string | number;
  asst_calls: number;
  asst_blocked: number;
  whatsapp: number;
  email: number;
  payments: number;
};

const toMonth = (r: MonthRow): CostMonth => ({
  month: r.month,
  educationAiMicroUsd: Number(r.edu_cost),
  educationAiCalls: r.edu_calls,
  educationAiBlocked: r.edu_blocked,
  assistantMicroUsd: Number(r.asst_cost),
  assistantCalls: r.asst_calls,
  assistantBlocked: r.asst_blocked,
  whatsappSent: r.whatsapp,
  emailSent: r.email,
  onlinePayments: r.payments,
});

export async function getRunningCosts(
  db: Database,
  context: AccessContext,
): Promise<RunningCosts> {
  assertCanAcrossAllBranches(context, "maintenance.view");
  const t = context.tenantId;
  const [rows, caps] = await Promise.all([
    db.execute<MonthRow>(monthsQuery(sql`s.tenant_id = ${t}`, COST_MONTHS)),
    db.execute<{ edu: string | null; asst: string | null }>(sql`select
      (select monthly_limit_micro_usd from education_ai_budgets where tenant_id = ${t})::text as edu,
      (select monthly_limit_micro_usd from assistant_budgets where tenant_id = ${t})::text as asst`),
  ]);
  const cap = caps.rows[0]!;
  return {
    educationCapMicroUsd: cap.edu === null ? null : Number(cap.edu),
    assistantCapMicroUsd: cap.asst === null ? null : Number(cap.asst),
    months: rows.rows.map(toMonth),
  };
}

/** For the provider's command only (`npm run costs`): every active institute, month by month, with its caps. */
export async function providerCostReport(db: Database, months = 3) {
  const [rows, institutes] = await Promise.all([
    db.execute<MonthRow>(
      monthsQuery(
        sql`s.tenant_id in (select id from tenants where status = 'active')`,
        Math.min(Math.max(months, 1), 24),
      ),
    ),
    db.execute<{
      id: string;
      slug: string;
      edu: string | null;
      asst: string | null;
    }>(sql`
      select t.id, t.slug,
        (select monthly_limit_micro_usd from education_ai_budgets b where b.tenant_id = t.id)::text as edu,
        (select monthly_limit_micro_usd from assistant_budgets b where b.tenant_id = t.id)::text as asst
      from tenants t where t.status = 'active' order by t.slug`),
  ]);
  return institutes.rows.map((i) => ({
    slug: i.slug,
    educationCapMicroUsd: i.edu === null ? null : Number(i.edu),
    assistantCapMicroUsd: i.asst === null ? null : Number(i.asst),
    months: rows.rows.filter((r) => r.tenant_id === i.id).map(toMonth),
  }));
}
