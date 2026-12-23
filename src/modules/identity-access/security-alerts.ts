import { createHash } from "node:crypto";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type {
  SecurityAlertKind,
  SignInOutcome,
} from "@/lib/db/schema/security";
import { writeAuditLog } from "@/modules/audit";
import { can, type AccessContext } from "./policy";

/**
 * Unusual-activity alerts for the owner (Phase 56, ADR-0084).
 *
 * The auth hooks record sign-ins, failed attempts and two-factor switch-offs in `sign_in_events` (no password, no
 * full IP, hashes only). The cron job turns them, and large exports from the audit log, into `security_alerts` for
 * each institute the person belongs to. Each alert is raised once (dedupe key) and stays until the owner
 * acknowledges it; nothing is blocked automatically.
 */
export const ALERT_RULES = {
  /** Failed sign-ins on one account within an hour. */
  failedSignIns: 10,
  /** Rows in one CSV export, or report cards in one zip. */
  exportRows: 200,
  exportCards: 50,
  /** "Night" in the institute's own time zone: from 22:00 to 06:00. */
  nightStartsHour: 22,
  nightEndsHour: 6,
  /** A device counts as new when it has not signed in to this account in the 90 days before. */
  deviceMemoryDays: 90,
  /** Sign-in events are kept this long. */
  keepEventsDays: 90,
} as const;

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

/** The network part of an IP address: IPv4 /24, IPv6 /48. Enough to tell places apart, not a person. */
export function networkOf(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const value = ip.trim();
  const v4 = value.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/);
  if (v4) return `${v4[1]}.${v4[2]}.${v4[3]}.0/24`;
  if (value.includes(":")) {
    const parts = value.split("::")[0]!.split(":").filter(Boolean);
    return `${parts.slice(0, 3).join(":")}::/48`;
  }
  return null;
}

/** First address of X-Forwarded-For (set by the host's proxy), else X-Real-IP. */
export function clientIp(headers: Headers | undefined): string | null {
  if (!headers) return null;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || null;
}

export const deviceKeyOf = (userAgent: string | null | undefined) =>
  userAgent ? sha256(userAgent.trim().toLowerCase()) : null;
export const emailHashOf = (email: string) =>
  sha256(email.trim().toLowerCase());

/** True when the hour (0–23, institute time) is at night. */
export const isNightHour = (hour: number) =>
  hour >= ALERT_RULES.nightStartsHour || hour < ALERT_RULES.nightEndsHour;

/** Best effort: a failure here never stops a sign-in. */
export async function recordSignInEvent(
  db: Database,
  input: {
    outcome: SignInOutcome;
    userId?: string | null;
    email?: string | null;
    ip?: string | null;
    userAgent?: string | null;
  },
): Promise<void> {
  try {
    let userId = input.userId ?? null;
    if (!userId && input.email) {
      const [user] = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.email, input.email.trim().toLowerCase()));
      userId = user?.id ?? null;
    }
    const emailHash = input.email ? emailHashOf(input.email) : null;
    if (!userId && !emailHash) return;
    await db.insert(schema.signInEvents).values({
      userId,
      emailHash,
      outcome: input.outcome,
      network: networkOf(input.ip),
      deviceKey: deviceKeyOf(input.userAgent),
    });
  } catch (error) {
    console.error("[security] sign-in event not recorded", {
      kind: error instanceof Error ? error.name : "error",
    });
  }
}

type NewAlert = {
  tenantId: string;
  kind: SecurityAlertKind;
  subjectUserId: string | null;
  details: Record<string, string | number>;
  dedupeKey: string;
  occurredAt: Date;
};

/**
 * Cron: raise alerts for events in the last two hours (each once, thanks to the dedupe key), and delete sign-in
 * events older than 90 days. Returns how many new alerts were raised.
 */
export async function scanSecurityAlerts(
  db: Database,
  now: Date = new Date(),
): Promise<number> {
  const since = new Date(now.getTime() - 2 * 3_600_000);
  const sinceIso = since.toISOString();
  const nowIso = now.toISOString();
  const alerts: NewAlert[] = [];

  // Many failed sign-ins on a member's account within one hour (bucketed by the hour, so one alert per hour).
  const failed = await db.execute<{
    tenant_id: string;
    user_id: string;
    bucket: string;
    n: number;
    last: Date;
  }>(sql`
    select m.tenant_id, e.user_id, to_char(date_trunc('hour', e.created_at), 'YYYY-MM-DD"T"HH24') as bucket,
      count(*)::int as n, max(e.created_at) as last
    from sign_in_events e
    join tenant_memberships m on m.user_id = e.user_id and m.status = 'active'
    where e.outcome = 'failure' and e.created_at >= ${sinceIso}::timestamptz and e.created_at <= ${nowIso}::timestamptz
    group by m.tenant_id, e.user_id, bucket
    having count(*) >= ${ALERT_RULES.failedSignIns}`);
  for (const r of failed.rows)
    alerts.push({
      tenantId: r.tenant_id,
      kind: "failed_sign_ins",
      subjectUserId: r.user_id,
      details: { attempts: r.n, hour: r.bucket },
      dedupeKey: `failed:${r.user_id}:${r.bucket}`,
      occurredAt: new Date(r.last),
    });

  // A successful sign-in at night (institute time) from a device this account has not used in 90 days.
  const night = await db.execute<{
    tenant_id: string;
    id: string;
    user_id: string;
    hour: number;
    network: string | null;
    created_at: Date;
  }>(sql`
    select m.tenant_id, e.id, e.user_id, e.network, e.created_at,
      extract(hour from e.created_at at time zone coalesce(s.timezone, 'UTC'))::int as hour
    from sign_in_events e
    join tenant_memberships m on m.user_id = e.user_id and m.status = 'active'
    left join tenant_settings s on s.tenant_id = m.tenant_id
    where e.outcome = 'success' and e.device_key is not null
      and e.created_at >= ${sinceIso}::timestamptz and e.created_at <= ${nowIso}::timestamptz
      and not exists (
        select 1 from sign_in_events p
        where p.user_id = e.user_id and p.outcome = 'success' and p.device_key = e.device_key
          and p.created_at < e.created_at
          and p.created_at >= e.created_at - make_interval(days => ${ALERT_RULES.deviceMemoryDays}))`);
  for (const r of night.rows)
    if (isNightHour(r.hour))
      alerts.push({
        tenantId: r.tenant_id,
        kind: "new_device_at_night",
        subjectUserId: r.user_id,
        details: { hour: r.hour, network: r.network ?? "unknown" },
        dedupeKey: `device:${r.id}`,
        occurredAt: new Date(r.created_at),
      });

  // Two-factor turned off by a member.
  const off = await db.execute<{
    tenant_id: string;
    id: string;
    user_id: string;
    created_at: Date;
  }>(sql`
    select m.tenant_id, e.id, e.user_id, e.created_at
    from sign_in_events e
    join tenant_memberships m on m.user_id = e.user_id and m.status = 'active'
    where e.outcome = 'two_factor_off'
      and e.created_at >= ${sinceIso}::timestamptz and e.created_at <= ${nowIso}::timestamptz`);
  for (const r of off.rows)
    alerts.push({
      tenantId: r.tenant_id,
      kind: "two_factor_off",
      subjectUserId: r.user_id,
      details: {},
      dedupeKey: `2fa:${r.id}`,
      occurredAt: new Date(r.created_at),
    });

  // Large exports, from the audit log (which every export writes).
  const exports = await db.execute<{
    tenant_id: string;
    id: string;
    actor_user_id: string | null;
    action: string;
    report: string | null;
    rows: number | null;
    created_at: Date;
  }>(sql`
    select a.tenant_id, a.id, a.actor_user_id, a.action, a.new_values->>'report' as report,
      coalesce((a.new_values->>'rows')::int, (a.new_values->>'cards')::int) as rows, a.created_at
    from audit_logs a
    where a.created_at >= ${sinceIso}::timestamptz and a.created_at <= ${nowIso}::timestamptz
      and ((a.action = 'report.exported' and (a.new_values->>'rows')::int >= ${ALERT_RULES.exportRows})
        or (a.action = 'report_cards.downloaded' and (a.new_values->>'cards')::int >= ${ALERT_RULES.exportCards}))`);
  for (const r of exports.rows)
    alerts.push({
      tenantId: r.tenant_id,
      kind: "bulk_export",
      subjectUserId: r.actor_user_id,
      details: {
        what:
          r.action === "report_cards.downloaded"
            ? "report_cards"
            : (r.report ?? "report"),
        rows: r.rows ?? 0,
      },
      dedupeKey: `export:${r.id}`,
      occurredAt: new Date(r.created_at),
    });

  let raised = 0;
  for (const alert of alerts) {
    const inserted = await db
      .insert(schema.securityAlerts)
      .values(alert)
      .onConflictDoNothing()
      .returning({ id: schema.securityAlerts.id });
    raised += inserted.length;
  }
  await db.execute(sql`
    delete from sign_in_events
    where created_at < ${nowIso}::timestamptz - make_interval(days => ${ALERT_RULES.keepEventsDays})`);
  return raised;
}

export type SecurityAlertView = {
  id: string;
  kind: SecurityAlertKind;
  subject: string | null;
  details: Record<string, string | number>;
  occurredAt: Date;
  acknowledgedAt: Date | null;
  acknowledgedBy: string | null;
};

export async function listSecurityAlerts(
  db: Database,
  context: AccessContext,
  filter: { open?: boolean } = {},
): Promise<SecurityAlertView[] | null> {
  if (!can(context, "security.alerts")) return null;
  const a = schema.securityAlerts;
  const subject = sql<
    string | null
  >`(select u.name from users u where u.id = ${a.subjectUserId})`;
  const ackBy = sql<
    string | null
  >`(select u.name from users u where u.id = ${a.acknowledgedByUserId})`;
  return db
    .select({
      id: a.id,
      kind: a.kind,
      subject,
      details: a.details,
      occurredAt: a.occurredAt,
      acknowledgedAt: a.acknowledgedAt,
      acknowledgedBy: ackBy,
    })
    .from(a)
    .where(
      and(
        eq(a.tenantId, context.tenantId),
        filter.open === false
          ? sql`${a.acknowledgedAt} is not null`
          : isNull(a.acknowledgedAt),
      ),
    )
    .orderBy(desc(a.occurredAt))
    .limit(200);
}

export async function openSecurityAlertCount(
  db: Database,
  context: AccessContext,
): Promise<number> {
  if (!can(context, "security.alerts")) return 0;
  const a = schema.securityAlerts;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(a)
    .where(and(eq(a.tenantId, context.tenantId), isNull(a.acknowledgedAt)));
  return row?.n ?? 0;
}

export async function acknowledgeSecurityAlert(
  db: Database,
  context: AccessContext,
  id: string,
): Promise<boolean> {
  if (!can(context, "security.alerts")) return false;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  return db.transaction(async (tx) => {
    const a = schema.securityAlerts;
    const done = await tx
      .update(a)
      .set({ acknowledgedAt: new Date(), acknowledgedByUserId: context.userId })
      .where(
        and(
          eq(a.tenantId, context.tenantId),
          eq(a.id, id),
          isNull(a.acknowledgedAt),
        ),
      )
      .returning({ id: a.id });
    if (!done.length) return false;
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "security_alert.acknowledged",
      resourceType: "security_alert",
      resourceId: id,
      requestId: context.requestId ?? null,
    });
    return true;
  });
}
