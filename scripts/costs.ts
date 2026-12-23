import { parseArgs } from "node:util";
import { createDb } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import { providerCostReport } from "../src/modules/growth/costs";
import { loadLocalEnv } from "./lib/load-env";

/**
 * AI cost per institute and month against its caps, with message and online payment counts (Phase 66, ADR-0071).
 *
 *   npm run costs                 # the last 3 months
 *   npm run costs -- --months 12
 *
 * Exits 1 when an institute used 90% or more of a cap this month, so cron can mail the provider.
 */
const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(2)}`;

async function main() {
  loadLocalEnv();
  const { values } = parseArgs({ options: { months: { type: "string" } } });
  const env = parseEnv();
  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  let alert = false;
  try {
    for (const i of await providerCostReport(db, Number(values.months ?? 3))) {
      console.log(
        `\n${i.slug}  caps: lessons AI ${i.educationCapMicroUsd === null ? "none" : usd(i.educationCapMicroUsd)}, assistant ${i.assistantCapMicroUsd === null ? "none" : usd(i.assistantCapMicroUsd)}`,
      );
      for (const [index, m] of i.months.entries()) {
        const near = (spent: number, cap: number | null) =>
          index === 0 && cap !== null && cap > 0 && spent >= cap * 0.9;
        const flag =
          near(m.educationAiMicroUsd, i.educationCapMicroUsd) ||
          near(m.assistantMicroUsd, i.assistantCapMicroUsd);
        if (flag) alert = true;
        console.log(
          `  ${m.month}  lessons AI ${usd(m.educationAiMicroUsd)} (${m.educationAiCalls} calls, ${m.educationAiBlocked} refused)  assistant ${usd(m.assistantMicroUsd)} (${m.assistantCalls}, ${m.assistantBlocked} refused)  WhatsApp ${m.whatsappSent}  email ${m.emailSent}  online payments ${m.onlinePayments}${flag ? "  ← 90% of a cap" : ""}`,
        );
      }
    }
  } finally {
    await pool.end();
  }
  if (alert) process.exit(1);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
