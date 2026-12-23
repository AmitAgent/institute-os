import { parseArgs } from "node:util";
import { createDb } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import { createAuth } from "../src/modules/identity-access/auth";
import { createUnconfiguredMailer } from "../src/modules/identity-access/mailer";
import {
  createUserWithPassword,
  findUserByEmail,
} from "../src/modules/identity-access/users";
import { provisionInstitute } from "./lib/provision-institute";
import { loadLocalEnv } from "./lib/load-env";
import { readNewPassword } from "./lib/password-prompt";

/**
 * Creates and sets up a new institute from a preset (Phase 66, ADR-0071). Configuration only, no code change:
 *
 *   npm run institute:create -- --slug sunrise-school-hisar --name "Sunrise School Hisar" \
 *     --preset haryana-board-school --owner-email owner@example.in --owner-name "Owner Name" \
 *     [--domain sunriseschool.in] [--branch "Hisar"] [--year 2027]
 *
 * The owner's login is created if the email has none (password from OWNER_PASSWORD or the hidden prompt, never an
 * argument); an existing account is not changed. Run it again after a failure: it finishes the half-made institute.
 * Next: the owner signs in and follows Getting started (/admin/onboarding).
 */
async function main() {
  loadLocalEnv();
  const { values } = parseArgs({
    options: {
      slug: { type: "string" },
      name: { type: "string" },
      preset: { type: "string" },
      "owner-email": { type: "string" },
      "owner-name": { type: "string" },
      domain: { type: "string" },
      branch: { type: "string" },
      year: { type: "string" },
    },
  });
  if (
    !values.slug ||
    !values.name ||
    !values.preset ||
    !values["owner-email"] ||
    !values["owner-name"]
  )
    throw new Error(
      'Usage: npm run institute:create -- --slug <slug> --name "<institute name>" --preset <preset> --owner-email <email> --owner-name "<name>" [--domain <domain>] [--branch "<branch name>"] [--year <start year>]',
    );
  const env = parseEnv();
  if (!env.AUTH_SECRET)
    throw new Error("AUTH_SECRET is not set (see .env.example).");
  const now = new Date();
  // Academic years here start in spring: before April the current one started last year.
  const startYear = values.year
    ? Number(values.year)
    : now.getUTCMonth() < 3
      ? now.getUTCFullYear() - 1
      : now.getUTCFullYear();

  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    const auth = createAuth({
      db,
      secret: env.AUTH_SECRET,
      baseURL: env.AUTH_BASE_URL ?? "http://localhost:3000",
      appEnv: env.APP_ENV,
      mailer: createUnconfiguredMailer(),
      loadTenantOrigins: async () => [],
    });
    let userId = (await findUserByEmail(auth, values["owner-email"]))?.id;
    if (!userId) {
      const password = await readNewPassword();
      const created = await createUserWithPassword(auth, {
        name: values["owner-name"],
        email: values["owner-email"],
        password,
      });
      userId = created.id;
      console.log(`Created the login for ${values["owner-email"]}.`);
    }
    const result = await provisionInstitute(db, {
      slug: values.slug,
      name: values.name,
      presetKey: values.preset,
      domain: values.domain ?? null,
      branchName: values.branch,
      startYear,
      ownerUserId: userId,
    });
    const c = result.counts;
    console.log(
      `${result.resumed ? "Finished" : "Created"} ${values.name} from ${values.preset} (version ${result.presetVersion}): ` +
        `${c.programs} programs, ${c.classes} classes, ${c.sections} sections, ${c.subjects} subjects, ${c.features} switches on.`,
    );
    console.log(
      `${values["owner-email"]} is the owner. Next: sign in and open Getting started (/admin/onboarding).`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error && error.name === "ZodError"
      ? "Invalid input: check the slug (lowercase letters, digits, dashes), the name, the domain and the year."
      : error instanceof Error
        ? error.message
        : error,
  );
  process.exit(1);
});
