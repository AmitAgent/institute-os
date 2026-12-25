import { parseArgs } from "node:util";
import { createDb } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import { writeProviderAudit } from "../src/modules/super-admin/audit";
import {
  linkPartner,
  setUpPartners,
} from "../src/modules/super-admin/partners";
import { loadLocalEnv } from "./lib/load-env";

/**
 * The partners of the business (Phase 86, ADR-0097). Once, after both have an account (`npm run provider:user`):
 *
 *   npm run provider:partners -- --partner "a@example.in,Full Name,50" --partner "b@example.in,Full Name,50"
 *   npm run provider:partners -- --link "new@example.in,Full Name"     (a partner got a new account)
 */
async function main() {
  loadLocalEnv();
  const { values } = parseArgs({
    options: {
      partner: { type: "string", multiple: true },
      link: { type: "string" },
    },
  });
  if (!values.partner === !values.link)
    throw new Error("Use --partner (once for each partner) or --link.");
  const split = (v: string) => v.split(",").map((x) => x.trim());
  const { db, pool } = createDb(parseEnv().DATABASE_URL, { max: 1 });
  try {
    if (values.partner)
      await setUpPartners(
        db,
        values.partner.map((v) => {
          const [email, name, share] = split(v);
          if (!email || !name || !Number(share))
            throw new Error('Give "email,name,share in percent".');
          return { email, name, sharePercent: Number(share) };
        }),
      );
    else {
      const [email, name] = split(values.link!);
      if (!email || !name) throw new Error('Give "email,name".');
      await linkPartner(db, { email, name });
    }
    await writeProviderAudit(db, {
      actor: "server script",
      action: values.partner ? "partners.set_up" : "partners.linked",
      outcome: "done",
    });
    console.log("Done.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
