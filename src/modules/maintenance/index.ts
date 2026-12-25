import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { schema } from "@/lib/db";
import {
  MAINTENANCE_FEE_PAISE,
  MAINTENANCE_GRACE_DAYS,
  MAINTENANCE_MAX_MONTHS,
  type MaintenanceKind,
  type MaintenanceRechargeStatus,
} from "@/lib/db/schema/maintenance";
import { writeAuditLog, type DbTransaction } from "@/modules/audit";
import {
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { institutionToday } from "@/modules/staff";

/**
 * Institute OS maintenance recharge (Phase 57.1, ADR-0062 amended). Prepaid, like a phone recharge: 1 to 12 months at ₹2,000 a
 * month. A new recharge starts the day after the current one ends (or today, once it has ended). After the last day
 * there are 7 days of grace, then the admin site is blocked until the next recharge; parent and student portals keep
 * working and no data is ever deleted. Only the provider records or cancels a recharge: its script, or the super admin
 * site (Phase 80, ADR-0092). The price was ₹1,111 before Phase 80; old recharges keep it.
 */
export {
  MAINTENANCE_FEE_PAISE,
  MAINTENANCE_GRACE_DAYS,
  MAINTENANCE_MAX_MONTHS,
};

const mr = schema.maintenanceRecharges;

/** Days before the end when the owner starts seeing a reminder. */
export const MAINTENANCE_REMIND_DAYS = 7;

export type MaintenanceState =
  /** No recharge recorded yet: nothing is blocked; the provider records the first (often free) recharge. */
  | "not_started"
  | "active"
  /** Active, ending within 7 days. */
  | "ending_soon"
  /** Ended, within the 7 days of grace. */
  | "grace"
  /** Grace over: the admin site is blocked until a recharge. */
  | "blocked";

export type MaintenanceStatus = {
  state: MaintenanceState;
  /** Last day covered (YYYY-MM-DD), or null when never recharged. */
  validUntil: string | null;
  /** Days left including today (active and ending_soon). */
  daysLeft: number | null;
  /** Last day of grace. */
  graceUntil: string | null;
};

export type MaintenanceRecharge = {
  id: string;
  months: number;
  kind: MaintenanceKind;
  amountPaise: number;
  startsOn: string;
  endsOn: string;
  paidOn: string | null;
  reference: string | null;
  note: string | null;
  status: MaintenanceRechargeStatus;
  cancelNote: string | null;
};

export type MaintenanceView = {
  feePaise: number;
  status: MaintenanceStatus;
  recharges: MaintenanceRecharge[];
};

export class MaintenanceInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MaintenanceInputError";
  }
}

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const toUtc = (day: string) => new Date(`${day}T00:00:00Z`);
const fromUtc = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(day: string, days: number): string {
  const d = toUtc(day);
  d.setUTCDate(d.getUTCDate() + days);
  return fromUtc(d);
}

const daysBetween = (from: string, to: string) =>
  Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / 86_400_000);

/** Same rule as PostgreSQL `date + interval 'n months'`: the day is clamped to the end of a shorter month. */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = index % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return fromUtc(new Date(Date.UTC(year, month, Math.min(d, last))));
}

/** Last day a recharge of `months` starting on `startsOn` covers. */
export const rechargeEndsOn = (startsOn: string, months: number) =>
  addDays(addMonths(startsOn, months), -1);

/** Pure: the state on `today` for a recharge that is valid until `validUntil`. */
export function maintenanceStatusOn(
  validUntil: string | null,
  today: string,
): MaintenanceStatus {
  if (!validUntil)
    return {
      state: "not_started",
      validUntil: null,
      daysLeft: null,
      graceUntil: null,
    };
  const graceUntil = addDays(validUntil, MAINTENANCE_GRACE_DAYS);
  if (today <= validUntil) {
    const daysLeft = daysBetween(today, validUntil) + 1;
    return {
      state: daysLeft <= MAINTENANCE_REMIND_DAYS ? "ending_soon" : "active",
      validUntil,
      daysLeft,
      graceUntil,
    };
  }
  return {
    state: today <= graceUntil ? "grace" : "blocked",
    validUntil,
    daysLeft: null,
    graceUntil,
  };
}

async function validUntilOf(
  db: Database | DbTransaction,
  tenantId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ endsOn: sql<string | null>`max(${mr.endsOn})::text` })
    .from(mr)
    .where(and(eq(mr.tenantId, tenantId), eq(mr.status, "active")));
  return row?.endsOn ?? null;
}

/**
 * The institute's recharge state today. No permission check: the access gate uses it on every request to decide
 * whether the admin site is blocked. It reveals nothing but dates.
 */
export async function getMaintenanceStatus(
  db: Database,
  tenantId: string,
): Promise<MaintenanceStatus> {
  const [validUntil, today] = await Promise.all([
    validUntilOf(db, tenantId),
    institutionToday(db, tenantId),
  ]);
  return maintenanceStatusOn(validUntil, today);
}

const toRecharge = (row: typeof mr.$inferSelect): MaintenanceRecharge => ({
  id: row.id,
  months: row.months,
  kind: row.kind as MaintenanceKind,
  amountPaise: row.amountPaise,
  startsOn: row.startsOn,
  endsOn: row.endsOn,
  paidOn: row.paidOn,
  reference: row.reference,
  note: row.note,
  status: row.status as MaintenanceRechargeStatus,
  cancelNote: row.cancelNote,
});

/** The owner's view: today's state and up to 24 recharges, newest first (cancelled ones included). */
export async function getMaintenanceView(
  db: Database,
  context: AccessContext,
): Promise<MaintenanceView> {
  assertCanAcrossAllBranches(context, "maintenance.view");
  return loadMaintenanceView(db, context.tenantId);
}

/** The same for the provider, who is no member of the institute. No permission check: super admin only. */
export async function loadMaintenanceView(
  db: Database,
  tenantId: string,
): Promise<MaintenanceView> {
  const [status, rows] = await Promise.all([
    getMaintenanceStatus(db, tenantId),
    db
      .select()
      .from(mr)
      .where(eq(mr.tenantId, tenantId))
      .orderBy(desc(mr.endsOn), desc(mr.createdAt))
      .limit(24),
  ]);
  return {
    feePaise: MAINTENANCE_FEE_PAISE,
    status,
    recharges: rows.map(toRecharge),
  };
}

/** One recharge's price today: months × ₹2,000. */
export const rechargePricePaise = (months: number) =>
  months * MAINTENANCE_FEE_PAISE;

export type RecordRechargeInput = {
  tenantId: string;
  months: number;
  kind: MaintenanceKind;
  /** YYYY-MM-DD, paid only. */
  paidOn?: string;
  reference?: string;
  note?: string;
  /** Where it was recorded, for the institute's audit log. */
  source?: "script" | "app";
  /**
   * What the person saw as "valid until" (null: none). If it is different now, nothing is recorded: a second click or an
   * old page must not add a second recharge.
   */
  expectedValidUntil?: string | null;
};

/** One recharge at a time per institute, so two recharges never cover the same days. */
const lockTenant = (tx: DbTransaction, tenantId: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('maintenance:' || ${tenantId}))`,
  );

/**
 * Provider-only (no signed-in member): adds a recharge. It starts the day after the current one ends, or today when
 * none is running (days in grace or blocked are not charged). Used by `scripts/maintenance.ts` and the super admin site, never by an
 * institute's page.
 */
export async function recordRecharge(
  db: Database,
  input: RecordRechargeInput,
): Promise<{ recharge: MaintenanceRecharge; status: MaintenanceStatus }> {
  const { months, kind } = input;
  if (
    !Number.isInteger(months) ||
    months < 1 ||
    months > MAINTENANCE_MAX_MONTHS
  )
    throw new MaintenanceInputError(
      `Months must be a whole number from 1 to ${MAINTENANCE_MAX_MONTHS}.`,
    );
  const reference = input.reference?.trim() || null;
  const note = input.note?.trim() || null;
  const paidOn = input.paidOn ?? null;
  if (kind === "paid") {
    if (!paidOn || !DAY.test(paidOn))
      throw new MaintenanceInputError(
        "A paid recharge needs --paid-on YYYY-MM-DD.",
      );
    if (!reference)
      throw new MaintenanceInputError(
        "A paid recharge needs --reference (UPI or bank reference).",
      );
  }
  if (kind === "free" && !note)
    throw new MaintenanceInputError("A free recharge needs --note (why).");
  if (reference && reference.length > 100)
    throw new MaintenanceInputError("Reference: at most 100 characters.");
  if (note && note.length > 300)
    throw new MaintenanceInputError("Note: at most 300 characters.");

  return db.transaction((tx) =>
    insertRecharge(tx, input, { months, kind, reference, note, paidOn }),
  );
}

/** Inside the caller's transaction (also used by the online payment, which marks its order in the same one). */
export async function insertRecharge(
  tx: DbTransaction,
  input: RecordRechargeInput,
  checked: {
    months: number;
    kind: MaintenanceKind;
    reference: string | null;
    note: string | null;
    paidOn: string | null;
    /** An online order keeps the price it was opened at. Everything else pays today's. */
    monthlyPaise?: number;
  },
): Promise<{ recharge: MaintenanceRecharge; status: MaintenanceStatus }> {
  const { months, kind, reference, note, paidOn } = checked;
  const monthlyPaise = checked.monthlyPaise ?? MAINTENANCE_FEE_PAISE;
  {
    await lockTenant(tx, input.tenantId);
    const [current, today] = await Promise.all([
      validUntilOf(tx, input.tenantId),
      institutionToday(tx, input.tenantId),
    ]);
    if (
      input.expectedValidUntil !== undefined &&
      input.expectedValidUntil !== current
    )
      throw new MaintenanceInputError(
        "The recharges changed since this page was opened. Nothing was recorded. Check the list and try again.",
      );
    const startsOn = current && current >= today ? addDays(current, 1) : today;
    const endsOn = rechargeEndsOn(startsOn, months);
    const [row] = await tx
      .insert(mr)
      .values({
        tenantId: input.tenantId,
        months,
        kind,
        monthlyPaise,
        amountPaise: kind === "paid" ? months * monthlyPaise : 0,
        startsOn,
        endsOn,
        paidOn: kind === "paid" ? paidOn : null,
        reference: kind === "paid" ? reference : null,
        note,
      })
      .returning();
    await writeAuditLog(tx, {
      tenantId: input.tenantId,
      actorUserId: null,
      source: input.source ?? "script",
      action: "maintenance.recharged",
      resourceType: "maintenance_recharge",
      resourceId: row!.id,
      newValues: {
        months,
        kind,
        amountPaise: row!.amountPaise,
        startsOn,
        endsOn,
        paidOn: row!.paidOn,
      },
    });
    return {
      recharge: toRecharge(row!),
      status: maintenanceStatusOn(endsOn, today),
    };
  }
}

/**
 * Provider-only: cancels the latest active recharge (one recorded by mistake). Only the latest, so no gap is left
 * between recharges. The row stays, marked cancelled with the reason.
 */
export async function cancelLatestRecharge(
  db: Database,
  input: {
    tenantId: string;
    note: string;
    source?: "script" | "app";
    /** The recharge the person chose to cancel; refused when it is no longer the latest one. */
    expectedId?: string;
  },
): Promise<{ recharge: MaintenanceRecharge; status: MaintenanceStatus }> {
  const note = input.note?.trim();
  if (!note) throw new MaintenanceInputError("Cancelling needs --note (why).");
  if (note.length > 300)
    throw new MaintenanceInputError("Note: at most 300 characters.");
  return db.transaction(async (tx) => {
    await lockTenant(tx, input.tenantId);
    const [latest] = await tx
      .select()
      .from(mr)
      .where(and(eq(mr.tenantId, input.tenantId), eq(mr.status, "active")))
      .orderBy(desc(mr.endsOn))
      .limit(1);
    if (!latest)
      throw new MaintenanceInputError("There is no active recharge to cancel.");
    if (input.expectedId !== undefined && input.expectedId !== latest.id)
      throw new MaintenanceInputError(
        "The recharges changed since this page was opened. Nothing was cancelled. Check the list and try again.",
      );
    const [row] = await tx
      .update(mr)
      .set({ status: "cancelled", cancelNote: note })
      .where(eq(mr.id, latest.id))
      .returning();
    await writeAuditLog(tx, {
      tenantId: input.tenantId,
      actorUserId: null,
      source: input.source ?? "script",
      action: "maintenance.recharge_cancelled",
      resourceType: "maintenance_recharge",
      resourceId: latest.id,
      previousValues: { status: "active" },
      newValues: { status: "cancelled", note },
    });
    const [validUntil, today] = await Promise.all([
      validUntilOf(tx, input.tenantId),
      institutionToday(tx, input.tenantId),
    ]);
    return {
      recharge: toRecharge(row!),
      status: maintenanceStatusOn(validUntil, today),
    };
  });
}
