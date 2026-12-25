import { parseArgs } from "node:util";
import { desc, eq } from "drizzle-orm";
import { schema } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import { formatPaise } from "../src/modules/finance/money";
import {
  cancelLatestRecharge,
  getMaintenanceStatus,
  MAINTENANCE_FEE_PAISE,
  MaintenanceInputError,
  type MaintenanceStatus,
  recordRecharge,
} from "../src/modules/maintenance";
import { todayInTimezone } from "../src/modules/academics-school/format";
import { toWhatsAppNumber } from "../src/integrations/whatsapp/phone";
import { openInstituteDb } from "./lib/institute-db";
import { loadLocalEnv } from "./lib/load-env";

/**
 * Provider-only: Institute OS maintenance recharge for one institute (Phase 57.1, ADR-0062 amended). Like a phone recharge:
 * 1 to 12 months at ₹2,000 a month, added on after the current recharge ends. The institute only sees it;
 * this script and the super admin site are the only writers, so nobody at an institute can recharge their own system.
 *
 *   npm run maintenance -- --tenant <slug> --list
 *   npm run maintenance -- --tenant <slug> --recharge 3 --reference UTR123456 [--paid-on 2026-12-19]
 *   npm run maintenance -- --tenant <slug> --free 1 --note "First month free"
 *   npm run maintenance -- --tenant <slug> --cancel-last --note "Wrong institute"     (undo the latest recharge)
 *   npm run maintenance -- --tenant <slug> --owner-whatsapp 9876543210   (where the reminder 7 days and 1 day before
 *                                                                        the end goes)
 *
 * `--tenant` may be left out locally (DEFAULT_TENANT_SLUG).
 */
const usage =
  "Usage: npm run maintenance -- --tenant <slug> (--list | --recharge <1-12> --reference <ref> [--paid-on YYYY-MM-DD] | --free <1-12> --note <why> | --cancel-last --note <why> | --owner-whatsapp <phone>)";

function describe(status: MaintenanceStatus) {
  if (!status.validUntil) return "not started (nothing is blocked)";
  const days = status.daysLeft === null ? "" : `, ${status.daysLeft} days left`;
  const until = `valid till ${status.validUntil}${days}`;
  if (status.state === "grace")
    return `ENDED ${status.validUntil}; grace until ${status.graceUntil}, then the admin site is blocked`;
  if (status.state === "blocked")
    return `BLOCKED (ended ${status.validUntil}, grace ended ${status.graceUntil})`;
  return status.state === "ending_soon" ? `${until} (ending soon)` : until;
}

function monthsOf(value: string | undefined): number {
  const n = Number(value);
  if (!value || !/^\d+$/.test(value) || n < 1 || n > 12)
    throw new MaintenanceInputError(
      "Months must be a whole number from 1 to 12.",
    );
  return n;
}

async function main() {
  loadLocalEnv();
  const { values } = parseArgs({
    options: {
      tenant: { type: "string" },
      list: { type: "boolean" },
      recharge: { type: "string" },
      free: { type: "string" },
      "cancel-last": { type: "boolean" },
      "paid-on": { type: "string" },
      reference: { type: "string" },
      note: { type: "string" },
      "owner-whatsapp": { type: "string" },
    },
  });
  const env = parseEnv();
  const isLocal = env.APP_ENV === "local" || env.APP_ENV === "test";
  const slug = values.tenant ?? (isLocal ? env.DEFAULT_TENANT_SLUG : undefined);
  const chosen = [
    values.list,
    values.recharge !== undefined,
    values.free !== undefined,
    values["cancel-last"],
    values["owner-whatsapp"] !== undefined,
  ].filter(Boolean).length;
  if (!slug || chosen !== 1) throw new MaintenanceInputError(usage);

  const { db, pool } = await openInstituteDb(env, slug, { max: 2 });
  try {
    const [tenant] = await db
      .select({ id: schema.tenants.id, name: schema.tenants.name })
      .from(schema.tenants)
      .where(eq(schema.tenants.slug, slug));
    if (!tenant)
      throw new MaintenanceInputError(`No institute with slug "${slug}".`);

    if (values.list) {
      const mr = schema.maintenanceRecharges;
      const rows = await db
        .select()
        .from(mr)
        .where(eq(mr.tenantId, tenant.id))
        .orderBy(desc(mr.endsOn), desc(mr.createdAt));
      console.log(
        `${tenant.name}: ${formatPaise(MAINTENANCE_FEE_PAISE)} a month; ${describe(await getMaintenanceStatus(db, tenant.id))}`,
      );
      if (!rows.length) console.log("  no recharges recorded yet");
      for (const r of rows)
        console.log(
          `  ${r.startsOn} → ${r.endsOn}  ${String(r.months).padStart(2)} mo  ${r.kind === "free" ? "free" : formatPaise(r.amountPaise)}  ${r.paidOn ?? ""}  ${r.reference ?? ""}  ${r.note ?? ""}${r.status === "cancelled" ? `  [CANCELLED: ${r.cancelNote}]` : ""}`,
        );
      return;
    }

    if (values["owner-whatsapp"] !== undefined) {
      const number = toWhatsAppNumber(values["owner-whatsapp"]);
      if (!number)
        throw new MaintenanceInputError(
          "Give a mobile number, e.g. 9876543210 or +91 98765 43210.",
        );
      await db
        .insert(schema.maintenanceContacts)
        .values({ tenantId: tenant.id, whatsappNumber: number })
        .onConflictDoUpdate({
          target: schema.maintenanceContacts.tenantId,
          set: { whatsappNumber: number },
        });
      console.log(
        `${tenant.name}: recharge reminders go to WhatsApp ${number.slice(0, -4).replace(/\d/g, "•")}${number.slice(-4)}.`,
      );
      return;
    }

    if (values["cancel-last"]) {
      const { recharge, status } = await cancelLatestRecharge(db, {
        tenantId: tenant.id,
        note: values.note ?? "",
      });
      console.log(
        `${tenant.name}: cancelled ${recharge.startsOn} → ${recharge.endsOn} (${recharge.months} mo). Now ${describe(status)}`,
      );
      return;
    }

    const [settings] = await db
      .select({ timezone: schema.tenantSettings.timezone })
      .from(schema.tenantSettings)
      .where(eq(schema.tenantSettings.tenantId, tenant.id));
    const today = todayInTimezone(new Date(), settings?.timezone ?? "UTC");
    const paid = values.recharge !== undefined;
    const { recharge, status } = await recordRecharge(db, {
      tenantId: tenant.id,
      months: monthsOf(paid ? values.recharge : values.free),
      kind: paid ? "paid" : "free",
      paidOn: paid ? (values["paid-on"] ?? today) : undefined,
      reference: values.reference,
      note: values.note,
    });
    console.log(
      `${tenant.name}: ${recharge.kind === "free" ? "free" : formatPaise(recharge.amountPaise)} for ${recharge.months} mo, ${recharge.startsOn} → ${recharge.endsOn}${recharge.reference ? `, ref ${recharge.reference}` : ""}. Now ${describe(status)}`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
