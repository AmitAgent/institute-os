import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { createDb } from "../src/lib/db";
import { assertSafeDatabaseOperation } from "../src/lib/db/safety";
import {
  academicYears,
  appMeta,
  branchPrograms,
  branches,
  coachingBatchSlots,
  coachingBatches,
  coachingCourseSubjects,
  coachingCourses,
  feeHeads,
  feeStructures,
  programs,
  schoolClasses,
  schoolSections,
  subjects,
  tenantBranding,
  tenantSettings,
  tenants,
} from "../src/lib/db/schema";
import { writeAuditLog } from "../src/modules/audit";
import { parseEnv } from "../src/lib/env";
import { suggestAcademicYear } from "../src/modules/academics-school/format";
import { ensureRoleTemplates } from "../src/modules/identity-access/role-sync";
import {
  DEV_ACADEMICS,
  DEV_COACHING,
  DEV_FEES,
  DEV_ORGANISATION,
  DEV_TENANT,
} from "./lib/dev-tenant";
import { loadLocalEnv } from "./lib/load-env";

/**
 * Synthetic development seed. Idempotent: running it twice leaves the same rows.
 * Seeds bookkeeping markers (Phase 03) and the development tenant (Phase 04). Later phases add
 * synthetic students etc. here, using obviously fake data.
 * NEVER put real student, parent, staff or payment data in a seed.
 */
export const SEED_ROWS = [
  { key: "seed.dataset", value: "synthetic-baseline-v1" },
  { key: "seed.data_classification", value: "synthetic-only" },
] as const;

async function main() {
  loadLocalEnv();
  const env = parseEnv();
  assertSafeDatabaseOperation({
    operation: "seed",
    appEnv: env.APP_ENV,
    nodeEnv: env.NODE_ENV,
    databaseUrl: env.DATABASE_URL,
    allowNonLocal: env.SEED_ALLOW_NON_LOCAL,
  });

  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    await db.transaction(async (tx) => {
      // Tenant first: settings and branding reference it by id. Each upsert skips no-op updates so
      // repeated seeding leaves updated_at untouched.
      const [tenant] = await tx
        .insert(tenants)
        .values(DEV_TENANT.tenant)
        .onConflictDoUpdate({
          target: tenants.slug,
          set: {
            name: sql`excluded.name`,
            status: sql`excluded.status`,
            primaryDomain: sql`excluded.primary_domain`,
          },
          setWhere: sql`(${tenants.name}, ${tenants.status}, ${tenants.primaryDomain}) is distinct from (excluded.name, excluded.status, excluded.primary_domain)`,
        })
        .returning({ id: tenants.id });
      const tenantId =
        tenant?.id ??
        (
          await tx
            .select({ id: tenants.id })
            .from(tenants)
            .where(eq(tenants.slug, DEV_TENANT.tenant.slug))
        )[0]!.id;

      await tx
        .insert(tenantSettings)
        .values({ tenantId, ...DEV_TENANT.settings })
        .onConflictDoUpdate({
          target: tenantSettings.tenantId,
          set: {
            defaultLanguage: sql`excluded.default_language`,
            timezone: sql`excluded.timezone`,
            currencyCode: sql`excluded.currency_code`,
            countryCode: sql`excluded.country_code`,
          },
          setWhere: sql`(${tenantSettings.defaultLanguage}, ${tenantSettings.timezone}, ${tenantSettings.currencyCode}, ${tenantSettings.countryCode}) is distinct from (excluded.default_language, excluded.timezone, excluded.currency_code, excluded.country_code)`,
        });

      await tx
        .insert(tenantBranding)
        .values({ tenantId, ...DEV_TENANT.branding })
        .onConflictDoUpdate({
          target: tenantBranding.tenantId,
          set: {
            brandName: sql`excluded.brand_name`,
            shortName: sql`excluded.short_name`,
            tagline: sql`excluded.tagline`,
            logoPath: sql`excluded.logo_path`,
            primaryColor: sql`excluded.primary_color`,
            accentColor: sql`excluded.accent_color`,
          },
          setWhere: sql`(${tenantBranding.brandName}, ${tenantBranding.shortName}, ${tenantBranding.tagline}, ${tenantBranding.logoPath}, ${tenantBranding.primaryColor}, ${tenantBranding.accentColor}) is distinct from (excluded.brand_name, excluded.short_name, excluded.tagline, excluded.logo_path, excluded.primary_color, excluded.accent_color)`,
        });

      // Branches, programs and which program runs where. Insert-if-missing, never update: once seeded this is
      // ordinary data an owner may edit or archive, and re-seeding must not undo that.
      const audit = (
        action: string,
        resourceType: string,
        resourceId: string,
      ) =>
        writeAuditLog(tx, {
          tenantId,
          actorUserId: null,
          source: "script",
          action,
          resourceType,
          resourceId,
          newValues: { seeded: true },
        });
      const programIds = new Map<string, string>();
      for (const program of DEV_ORGANISATION.programs) {
        const [created] = await tx
          .insert(programs)
          .values({ tenantId, ...program })
          .onConflictDoNothing({ target: [programs.tenantId, programs.code] })
          .returning({ id: programs.id });
        if (created) await audit("program.created", "program", created.id);
        const id =
          created?.id ??
          (
            await tx
              .select({ id: programs.id })
              .from(programs)
              .where(
                and(
                  eq(programs.tenantId, tenantId),
                  eq(programs.code, program.code),
                ),
              )
          )[0]!.id;
        programIds.set(program.code, id);
      }
      for (const { offers, ...branch } of DEV_ORGANISATION.branches) {
        const [created] = await tx
          .insert(branches)
          .values({ tenantId, ...branch })
          .onConflictDoNothing({ target: [branches.tenantId, branches.code] })
          .returning({ id: branches.id });
        if (created) await audit("branch.created", "branch", created.id);
        const branchId =
          created?.id ??
          (
            await tx
              .select({ id: branches.id })
              .from(branches)
              .where(
                and(
                  eq(branches.tenantId, tenantId),
                  eq(branches.code, branch.code),
                ),
              )
          )[0]!.id;
        for (const programCode of offers) {
          const [link] = await tx
            .insert(branchPrograms)
            .values({
              tenantId,
              branchId,
              programId: programIds.get(programCode)!,
            })
            .onConflictDoNothing({
              target: [
                branchPrograms.tenantId,
                branchPrograms.branchId,
                branchPrograms.programId,
              ],
            })
            .returning({ id: branchPrograms.id });
          if (link)
            await audit("branch_program.offered", "branch_program", link.id);
        }
      }

      // School academic structure (Phase 12). Seeded ONCE: an academic year only if the institute has none, and the
      // classes, sections and subjects of a school-style program only while that program has none of that kind. After
      // that it is ordinary data an owner may rename or archive, and re-seeding must not undo it.
      const [anyYear] = await tx
        .select({ id: academicYears.id })
        .from(academicYears)
        .where(eq(academicYears.tenantId, tenantId))
        .limit(1);
      if (!anyYear) {
        const year = suggestAcademicYear(
          DEV_ACADEMICS.firstYearStart.year,
          DEV_ACADEMICS.firstYearStart.month,
        );
        const [created] = await tx
          .insert(academicYears)
          .values({ tenantId, ...year })
          .returning({ id: academicYears.id });
        await audit("academic_year.created", "academic_year", created!.id);
      }
      const [seedYear] = await tx
        .select({ id: academicYears.id })
        .from(academicYears)
        .where(
          and(
            eq(academicYears.tenantId, tenantId),
            isNull(academicYears.archivedAt),
          ),
        )
        .orderBy(desc(academicYears.startsOn))
        .limit(1);
      const schoolPairs = await tx
        .select({ id: branchPrograms.id, branchId: branchPrograms.branchId })
        .from(branchPrograms)
        .innerJoin(
          programs,
          and(
            eq(programs.tenantId, branchPrograms.tenantId),
            eq(programs.id, branchPrograms.programId),
          ),
        )
        .where(
          and(
            eq(branchPrograms.tenantId, tenantId),
            eq(programs.academicModel, "school"),
            isNull(branchPrograms.archivedAt),
            isNull(programs.archivedAt),
          ),
        );
      for (const pair of schoolPairs) {
        const [anyClass] = await tx
          .select({ id: schoolClasses.id })
          .from(schoolClasses)
          .where(
            and(
              eq(schoolClasses.tenantId, tenantId),
              eq(schoolClasses.branchProgramId, pair.id),
            ),
          )
          .limit(1);
        if (!anyClass) {
          for (const klass of DEV_ACADEMICS.classes) {
            const [createdClass] = await tx
              .insert(schoolClasses)
              .values({
                tenantId,
                branchProgramId: pair.id,
                branchId: pair.branchId,
                ...klass,
              })
              .returning({ id: schoolClasses.id });
            await audit(
              "school_class.created",
              "school_class",
              createdClass!.id,
            );
            if (!seedYear) continue;
            for (const name of DEV_ACADEMICS.sections) {
              const [createdSection] = await tx
                .insert(schoolSections)
                .values({
                  tenantId,
                  branchProgramId: pair.id,
                  branchId: pair.branchId,
                  classId: createdClass!.id,
                  academicYearId: seedYear.id,
                  name,
                })
                .returning({ id: schoolSections.id });
              await audit(
                "school_section.created",
                "school_section",
                createdSection!.id,
              );
            }
          }
        }
        const [anySubject] = await tx
          .select({ id: subjects.id })
          .from(subjects)
          .where(
            and(
              eq(subjects.tenantId, tenantId),
              eq(subjects.branchProgramId, pair.id),
            ),
          )
          .limit(1);
        if (!anySubject) {
          for (const [index, name] of DEV_ACADEMICS.subjects.entries()) {
            const [createdSubject] = await tx
              .insert(subjects)
              .values({
                tenantId,
                branchProgramId: pair.id,
                branchId: pair.branchId,
                name,
                sortOrder: index + 1,
              })
              .returning({ id: subjects.id });
            await audit("subject.created", "subject", createdSubject!.id);
          }
        }
      }

      // DUMMY coaching structure (Phase 13A), seeded ONCE per coaching-style program at a branch: its subjects only
      // while it has none, its courses (with subject links, batches and timings) only while it has no course. Made-up
      // examples for local development; see DEV_COACHING.
      const coachingPairs = await tx
        .select({ id: branchPrograms.id, branchId: branchPrograms.branchId })
        .from(branchPrograms)
        .innerJoin(
          programs,
          and(
            eq(programs.tenantId, branchPrograms.tenantId),
            eq(programs.id, branchPrograms.programId),
          ),
        )
        .where(
          and(
            eq(branchPrograms.tenantId, tenantId),
            eq(programs.academicModel, "coaching"),
            isNull(branchPrograms.archivedAt),
            isNull(programs.archivedAt),
          ),
        );
      for (const pair of coachingPairs) {
        const [anySubject] = await tx
          .select({ id: subjects.id })
          .from(subjects)
          .where(
            and(
              eq(subjects.tenantId, tenantId),
              eq(subjects.branchProgramId, pair.id),
            ),
          )
          .limit(1);
        if (!anySubject) {
          for (const [index, name] of DEV_COACHING.subjects.entries()) {
            const [createdSubject] = await tx
              .insert(subjects)
              .values({
                tenantId,
                branchProgramId: pair.id,
                branchId: pair.branchId,
                name,
                sortOrder: index + 1,
              })
              .returning({ id: subjects.id });
            await audit("subject.created", "subject", createdSubject!.id);
          }
        }
        const [anyCourse] = await tx
          .select({ id: coachingCourses.id })
          .from(coachingCourses)
          .where(
            and(
              eq(coachingCourses.tenantId, tenantId),
              eq(coachingCourses.branchProgramId, pair.id),
            ),
          )
          .limit(1);
        if (anyCourse) continue;
        const pairSubjects = await tx
          .select({ id: subjects.id, name: subjects.name })
          .from(subjects)
          .where(
            and(
              eq(subjects.tenantId, tenantId),
              eq(subjects.branchProgramId, pair.id),
            ),
          );
        for (const course of DEV_COACHING.courses) {
          const [createdCourse] = await tx
            .insert(coachingCourses)
            .values({
              tenantId,
              branchId: pair.branchId,
              branchProgramId: pair.id,
              name: course.name,
            })
            .returning({ id: coachingCourses.id });
          await audit(
            "coaching_course.created",
            "coaching_course",
            createdCourse!.id,
          );
          for (const subjectName of course.subjects) {
            const subject = pairSubjects.find((s) => s.name === subjectName);
            if (!subject) continue;
            await tx.insert(coachingCourseSubjects).values({
              tenantId,
              courseId: createdCourse!.id,
              subjectId: subject.id,
              branchProgramId: pair.id,
            });
          }
          for (const batch of course.batches) {
            const [createdBatch] = await tx
              .insert(coachingBatches)
              .values({
                tenantId,
                courseId: createdCourse!.id,
                name: batch.name,
                capacity: batch.capacity,
              })
              .returning({ id: coachingBatches.id });
            await tx.insert(coachingBatchSlots).values(
              batch.slots.map((slot) => ({
                ...slot,
                tenantId,
                batchId: createdBatch!.id,
              })),
            );
            await audit(
              "coaching_batch.created",
              "coaching_batch",
              createdBatch!.id,
            );
          }
        }
      }

      // DEMO fee heads and structures (Phase 15A.2), only for an institute with no fee heads at all; see DEV_FEES.
      const [anyHead] = await tx
        .select({ id: feeHeads.id })
        .from(feeHeads)
        .where(eq(feeHeads.tenantId, tenantId))
        .limit(1);
      if (!anyHead) {
        const headIds = new Map<string, string>();
        for (const name of DEV_FEES.heads) {
          const [head] = await tx
            .insert(feeHeads)
            .values({ tenantId, name })
            .returning({ id: feeHeads.id });
          headIds.set(name, head!.id);
          await audit("fee_head.created", "fee_head", head!.id);
        }
        const pairs = await tx
          .select({
            id: branchPrograms.id,
            branchId: branchPrograms.branchId,
            model: programs.academicModel,
          })
          .from(branchPrograms)
          .innerJoin(
            programs,
            and(
              eq(programs.tenantId, branchPrograms.tenantId),
              eq(programs.id, branchPrograms.programId),
            ),
          )
          .where(
            and(
              eq(branchPrograms.tenantId, tenantId),
              isNull(branchPrograms.archivedAt),
              isNull(programs.archivedAt),
            ),
          );
        for (const pair of pairs) {
          const rows =
            pair.model === "coaching"
              ? DEV_FEES.structures.coaching
              : DEV_FEES.structures.school;
          for (const row of rows) {
            const [created] = await tx
              .insert(feeStructures)
              .values({
                tenantId,
                feeHeadId: headIds.get(row.head)!,
                branchProgramId: pair.id,
                branchId: pair.branchId,
                name: row.name,
                amountPaise: row.amountPaise,
                scheduleKind: row.scheduleKind,
                intervalMonths: row.intervalMonths,
                dueDay: row.dueDay,
              })
              .returning({ id: feeStructures.id });
            await audit("fee_structure.created", "fee_structure", created!.id);
          }
        }
      }

      for (const row of SEED_ROWS) {
        await tx
          .insert(appMeta)
          .values(row)
          .onConflictDoUpdate({
            target: appMeta.key,
            set: { value: sql`excluded.value` },
            // Skip no-op updates so repeated seeding does not touch updated_at.
            setWhere: sql`${appMeta.value} is distinct from excluded.value`,
          });
      }
    });
    // The tenant row now exists, so give it its role templates (idempotent).
    const [seeded] = await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.slug, DEV_TENANT.tenant.slug));
    if (seeded) await ensureRoleTemplates(db, seeded.id);
    console.log(
      `Seeded ${SEED_ROWS.length} bookkeeping rows, tenant "${DEV_TENANT.tenant.slug}" and its branches and programs, its school academic structure, its dummy coaching structure and its demo fees (idempotent).`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
