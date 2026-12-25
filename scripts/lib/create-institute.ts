import { resolve } from "node:path";
import { createDb } from "../../src/lib/db";
import { urlForDatabase } from "../../src/lib/db/institutes";
import {
  databaseUser,
  migrationDatabaseUrl,
  type ServerEnv,
} from "../../src/lib/env";
import { createAuth } from "../../src/modules/identity-access/auth";
import { createUnconfiguredMailer } from "../../src/modules/identity-access/mailer";
import {
  createUserWithPassword,
  createUserWithPasswordHash,
  findUserByEmail,
} from "../../src/modules/identity-access/users";
import {
  loadPresets,
  readPresetFiles,
} from "../../src/modules/tenancy/presets";
import { roleNames } from "../db-roles";
import { createInstituteDatabase } from "./institute-database";
import {
  provisionInstitute,
  type ProvisionResult,
} from "./provision-institute";

/**
 * Everything it takes to make an institute (Phase 66, ADR-0071; Phase 55, ADR-0086), for `npm run institute:create` and
 * for `npm run institute:jobs` (Phase 83, ADR-0096). Safe to run again after a failure: it finishes a half-made one.
 */

/** Academic years here start in spring: before April the current one started last year. */
export const currentStartYear = (now = new Date()) =>
  now.getUTCMonth() < 3 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();

export type CreateInstituteInput = {
  slug: string;
  name: string;
  presetKey: string;
  domain: string | null;
  branchName?: string;
  startYear: number;
  /** Phase 78 (ADR-0090): on a server, keep every institute in one database on purpose. */
  sharedDatabase?: boolean;
  owner: {
    email: string;
    name: string;
    /** Asked for only when the email has no login yet. */
    password: () => Promise<{ password: string } | { passwordHash: string }>;
  };
  log?: (line: string) => void;
  /** Tests: other roles, or a migrated database to copy. */
  roles?: { backup: string };
  template?: string;
};

export async function createInstitute(
  env: ServerEnv,
  input: CreateInstituteInput,
): Promise<ProvisionResult> {
  if (!env.AUTH_SECRET)
    throw new Error("AUTH_SECRET is not set (see .env.example).");
  const log = input.log ?? (() => {});
  const perInstitute = env.DATABASE_MODE === "per_institute";
  // Phase 78 (ADR-0090): on servers a new institute gets its own database, unless the provider says otherwise.
  if (
    (env.APP_ENV === "staging" || env.APP_ENV === "production") &&
    !perInstitute &&
    !input.sharedDatabase
  )
    throw new Error(
      "Set DATABASE_MODE=per_institute (and INSTITUTE_DB_PASSWORD_KEY) before creating an institute on a server: moving one to its own database later is manual work. To keep every institute in one database on purpose, add --shared-database.",
    );

  // One database per institute (Phase 55, ADR-0086): its own database and role first, then everything below in it.
  let instituteUrl = env.DATABASE_URL;
  if (perInstitute) {
    const adminUrl = process.env.DB_ADMIN_URL;
    if (!adminUrl)
      throw new Error(
        "Set DB_ADMIN_URL (a superuser): a new institute gets its own database and role.",
      );
    const migrationUrl = migrationDatabaseUrl(env);
    const control = createDb(env.DATABASE_URL, { max: 1 });
    try {
      const { databaseName } = await createInstituteDatabase({
        adminUrl,
        migrationUrl,
        control: control.db,
        passwordKey: env.INSTITUTE_DB_PASSWORD_KEY!,
        roles: {
          migrator: databaseUser(migrationUrl),
          backup:
            input.roles?.backup ??
            roleNames(process.env.DB_ROLE_PREFIX ?? "").backup,
        },
        slug: input.slug,
        domain: input.domain,
        ...(input.template ? { template: input.template } : {}),
      });
      instituteUrl = urlForDatabase(migrationUrl, databaseName);
      log(`Database ${databaseName} is ready for ${input.slug}.`);
    } finally {
      await control.pool.end();
    }
    const presets = createDb(instituteUrl, { max: 1 });
    try {
      await loadPresets(
        presets.db,
        readPresetFiles(resolve("config/institute-presets")),
      );
    } finally {
      await presets.pool.end();
    }
  }

  const { db, pool } = createDb(instituteUrl, { max: 1 });
  try {
    const auth = createAuth({
      db,
      secret: env.AUTH_SECRET,
      baseURL: env.AUTH_BASE_URL ?? "http://localhost:3000",
      appEnv: env.APP_ENV,
      mailer: createUnconfiguredMailer(),
      loadTenantOrigins: async () => [],
    });
    const { email, name } = input.owner;
    let userId = (await findUserByEmail(auth, email))?.id;
    if (!userId) {
      const secret = await input.owner.password();
      const created =
        "password" in secret
          ? await createUserWithPassword(auth, { name, email, ...secret })
          : await createUserWithPasswordHash(auth, { name, email, ...secret });
      userId = created.id;
      log(`Created the login for ${email}.`);
    }
    return await provisionInstitute(db, {
      slug: input.slug,
      name: input.name,
      presetKey: input.presetKey,
      domain: input.domain,
      branchName: input.branchName,
      startYear: input.startYear,
      ownerUserId: userId,
    });
  } finally {
    await pool.end();
  }
}
