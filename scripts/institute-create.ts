import { parseArgs } from "node:util";
import { parseEnv } from "../src/lib/env";
import { createInstitute, currentStartYear } from "./lib/create-institute";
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
 *
 * DATABASE_MODE=per_institute (Phase 55, ADR-0086): also creates the institute's own database and role (needs
 * DB_ADMIN_URL, a superuser), migrates it, loads the presets into it and registers it in the control database.
 * On staging and production this mode is required, unless --shared-database is given (Phase 78, ADR-0090).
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
      "shared-database": { type: "boolean" },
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
  const result = await createInstitute(env, {
    slug: values.slug,
    name: values.name,
    presetKey: values.preset,
    domain: values.domain ?? null,
    branchName: values.branch,
    startYear: values.year ? Number(values.year) : currentStartYear(),
    sharedDatabase: values["shared-database"] === true,
    owner: {
      email: values["owner-email"],
      name: values["owner-name"],
      password: async () => ({ password: await readNewPassword() }),
    },
    log: console.log,
  });
  const c = result.counts;
  console.log(
    `${result.resumed ? "Finished" : "Created"} ${values.name} from ${values.preset} (version ${result.presetVersion}): ` +
      `${c.programs} programs, ${c.classes} classes, ${c.sections} sections, ${c.subjects} subjects, ${c.features} switches on.`,
  );
  console.log(
    `${values["owner-email"]} is the owner. Next: sign in and open Getting started (/admin/onboarding).`,
  );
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
