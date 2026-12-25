import { and, eq, inArray, sql } from "drizzle-orm";
import { createDb, schema, type Database } from "../src/lib/db";
import { parseEnv, type ServerEnv } from "../src/lib/env";
import { recordRecharge } from "../src/modules/maintenance";
import { writeProviderAudit } from "../src/modules/super-admin/audit";
import { writeDetails } from "../src/modules/super-admin/details";
import { linkHelper } from "../src/modules/super-admin/helpers";
import { providerToday } from "../src/modules/super-admin/input";
import { createInstitute } from "./lib/create-institute";
import { openInstituteDb } from "./lib/institute-db";
import { loadLocalEnv } from "./lib/load-env";
import { ProvisionError } from "./lib/provision-institute";

/**
 * Makes the institutes asked for on the super admin site (Phase 83, ADR-0096). Cron runs it every minute:
 *
 *   npm run --silent institute:jobs
 *
 * It needs what `institute:create` needs (DB_ADMIN_URL, a superuser), which the website itself never gets. One runs at a
 * time. A job stopped half way is done again from the start, which finishes it. Prints and exits 1 only when one failed.
 */
const pj = schema.providerInstituteJobs;
type Job = typeof pj.$inferSelect;

/** Words for the provider's screen. An unknown error may name servers or data, so only its kind is kept. */
function problemOf(error: unknown): string {
  if (error instanceof ProvisionError) return error.message;
  const { name, code } = error as { name?: string; code?: string };
  return `It could not be finished (${code ?? name ?? "unknown"}). The server's log has more. You can try again.`;
}

async function make(
  env: ServerEnv,
  control: Database,
  job: Job,
  options: { roles?: { backup: string }; template?: string },
): Promise<void> {
  const { input } = job;
  try {
    await createInstitute(env, {
      slug: job.slug,
      name: job.name,
      presetKey: input.presetKey,
      domain: input.domain,
      branchName: input.branchName,
      startYear: input.startYear,
      owner: {
        email: input.ownerEmail,
        name: input.ownerName,
        password: async () => ({ passwordHash: job.ownerPasswordHash! }),
      },
      ...options,
    });
  } catch (error) {
    // An earlier try got this far and stopped below. A first try never sees this: the form refuses a used name.
    if (!(
      error instanceof ProvisionError &&
      error.code === "already_created" &&
      job.attempts > 1
    ))
      throw error;
  }

  // The free first month (ADR-0095), so that the block for non-payment can work from then on.
  const institute = await openInstituteDb(env, job.slug);
  try {
    const [row] = (
      await institute.db.execute<{ id: string; recharged: boolean }>(sql`
        select t.id, exists (select 1 from maintenance_recharges r where r.tenant_id = t.id) as recharged
        from tenants t where t.slug = ${job.slug}`)
    ).rows;
    if (!row!.recharged)
      await recordRecharge(institute.db, {
        tenantId: row!.id,
        kind: "free",
        months: input.freeMonths,
        note:
          input.details.kind === "customer"
            ? "First month, included in the one-time fee"
            : "Free period",
        source: "script",
        expectedValidUntil: null,
      });
  } finally {
    await institute.pool.end();
  }

  await control.transaction(async (tx) => {
    const db = tx as unknown as Database;
    const pi = schema.providerInstitutes;
    const [known] = await tx.select().from(pi).where(eq(pi.slug, job.slug));
    if (!known)
      await writeDetails(db, job.slug, {
        ...input.details,
        setupPaidOn: null,
        setupReference: null,
        trainingDoneOn: null,
      });
    const pl = schema.providerHelperLinks;
    const [linked] = await tx
      .select({ id: pl.id })
      .from(pl)
      .where(eq(pl.instituteSlug, job.slug))
      .limit(1);
    const [helper] =
      input.helper === null
        ? []
        : await tx
            .select()
            .from(schema.providerHelpers)
            .where(eq(schema.providerHelpers.number, input.helper));
    // A helper who left in the meantime is not linked: the provider sees "No helper yet" and chooses another.
    if (!linked && helper && !helper.leftOn)
      await linkHelper(tx, job.slug, helper.number, providerToday());
    await tx
      .update(pj)
      .set({ status: "done", ownerPasswordHash: null })
      .where(eq(pj.id, job.id));
    await writeProviderAudit(db, {
      actor: "server script",
      action: "institute.created",
      outcome: "done",
      instituteSlug: job.slug,
    });
  });
}

export async function runInstituteJobs(
  env: ServerEnv,
  options: { roles?: { backup: string }; template?: string } = {},
): Promise<{ done: string[]; failed: string[] }> {
  const { db: control, pool } = createDb(env.DATABASE_URL, { max: 1 });
  const done: string[] = [];
  const failed: string[] = [];
  try {
    // Held by this one connection until the pool ends. Another run in progress: nothing to do.
    const lock = await control.execute<{ ok: boolean }>(
      sql`select pg_try_advisory_lock(hashtext('provider:institute-jobs')) as ok`,
    );
    if (!lock.rows[0]!.ok) return { done, failed };
    for (;;) {
      // With the lock held, a "running" one was interrupted.
      const [next] = await control
        .select({ id: pj.id })
        .from(pj)
        .where(inArray(pj.status, ["waiting", "running"]))
        .orderBy(pj.createdAt)
        .limit(1);
      if (!next) return { done, failed };
      const [job] = await control
        .update(pj)
        .set({ status: "running", attempts: sql`${pj.attempts} + 1` })
        .where(
          and(eq(pj.id, next.id), inArray(pj.status, ["waiting", "running"])),
        )
        .returning();
      if (!job) continue;
      try {
        await make(env, control, job, options);
        done.push(job.slug);
      } catch (error) {
        console.error(
          `${job.slug}:`,
          error instanceof Error ? error.message : error,
        );
        failed.push(job.slug);
        await control
          .update(pj)
          .set({ status: "failed", problem: problemOf(error).slice(0, 500) })
          .where(eq(pj.id, job.id));
        await writeProviderAudit(control, {
          actor: "server script",
          action: "institute.created",
          outcome: "failed",
          instituteSlug: job.slug,
        });
      }
    }
  } finally {
    await pool.end();
  }
}

if (process.argv[1]?.endsWith("institute-jobs.ts")) {
  loadLocalEnv();
  runInstituteJobs(parseEnv()).then(
    ({ done, failed }) => {
      for (const slug of done) console.log(`${slug} is ready.`);
      if (failed.length) process.exitCode = 1;
    },
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    },
  );
}
