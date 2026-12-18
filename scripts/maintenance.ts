import { parseArgs } from "node:util";
import { eq } from "drizzle-orm";
import { createDb, schema } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import { formatPaise } from "../src/modules/finance/money";
import {
  MAINTENANCE_FEE_PAISE,
  MaintenanceInputError,
  recordMaintenance,
} from "../src/modules/maintenance";
import { todayInTimezone } from "../src/modules/academics-school/format";
import { loadLocalEnv } from "./lib/load-env";

/**
 * Provider-only: record the Institute OS maintenance charge for one institute (Phase 57, ADR-0062).
 * The app only shows it; this script is the only writer, so nobody at an institute can mark their own month paid.
 *
 *   npm run maintenance -- --tenant <slug> --list
 *   npm run maintenance -- --tenant <slug> --month 2026-12 --paid --reference UTR123456 [--paid-on 2026-12-05]
 *   npm run maintenance -- --tenant <slug> --month 2026-12 --waive --note "First institute, free month"
 *   npm run maintenance -- --tenant <slug> --month 2026-12 --due        (undo a mistake)
 *
 * The amount is always the fixed fee (₹1,111). `--tenant` may be left out locally (DEFAULT_TENANT_SLUG).
 */
const usage =
  "Usage: npm run maintenance -- --tenant <slug> (--list | --month YYYY-MM (--paid --reference <ref> [--paid-on YYYY-MM-DD] | --waive --note <why> | --due))";

async function main() {
  loadLocalEnv();
  const { values } = parseArgs({
    options: {
      tenant: { type: "string" },
      month: { type: "string" },
      list: { type: "boolean" },
      paid: { type: "boolean" },
      waive: { type: "boolean" },
      due: { type: "boolean" },
      "paid-on": { type: "string" },
      reference: { type: "string" },
      note: { type: "string" },
    },
  });
  const env = parseEnv();
  const isLocal = env.APP_ENV === "local" || env.APP_ENV === "test";
  const slug = values.tenant ?? (isLocal ? env.DEFAULT_TENANT_SLUG : undefined);
  const chosen = [values.paid, values.waive, values.due].filter(Boolean).length;
  if (!slug || (!values.list && (!values.month || chosen !== 1)))
    throw new MaintenanceInputError(usage);

  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    const [tenant] = await db
      .select({ id: schema.tenants.id, name: schema.tenants.name })
      .from(schema.tenants)
      .where(eq(schema.tenants.slug, slug));
    if (!tenant)
      throw new MaintenanceInputError(`No institute with slug "${slug}".`);

    if (values.list) {
      const rows = await db
        .select()
        .from(schema.maintenanceCharges)
        .where(eq(schema.maintenanceCharges.tenantId, tenant.id))
        .orderBy(schema.maintenanceCharges.periodMonth);
      console.log(
        `${tenant.name}: maintenance ${formatPaise(MAINTENANCE_FEE_PAISE)} a month`,
      );
      if (!rows.length) console.log("  no months recorded yet");
      for (const r of rows)
        console.log(
          `  ${r.periodMonth.slice(0, 7)}  ${r.status.padEnd(6)}  ${formatPaise(r.amountPaise)}  ${r.paidOn ?? ""}  ${r.reference ?? ""}  ${r.note ?? ""}`,
        );
      return;
    }

    const [settings] = await db
      .select({ timezone: schema.tenantSettings.timezone })
      .from(schema.tenantSettings)
      .where(eq(schema.tenantSettings.tenantId, tenant.id));
    const today = todayInTimezone(new Date(), settings?.timezone ?? "UTC");
    const status = values.paid ? "paid" : values.waive ? "waived" : "due";
    const result = await recordMaintenance(db, {
      tenantId: tenant.id,
      month: values.month!,
      status,
      paidOn: status === "paid" ? (values["paid-on"] ?? today) : undefined,
      reference: values.reference,
      note: values.note,
    });
    console.log(
      `${tenant.name} ${result.month}: ${result.status} (${formatPaise(result.amountPaise)})${result.paidOn ? ` on ${result.paidOn}, ref ${result.reference}` : ""}${result.note ? ` (${result.note})` : ""}`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
