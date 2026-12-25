import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "../../src/lib/db";
import type { FeatureFlagKey } from "../../src/lib/db/schema/operations";
import { suggestAcademicYear } from "../../src/modules/academics-school/format";
import { writeAuditLog } from "../../src/modules/audit";
import { bootstrapOwnerUnchecked } from "../../src/modules/identity-access/membership-store";
import { ensureRoleTemplates } from "../../src/modules/identity-access/role-sync";
import { normalizeHost } from "../../src/modules/tenancy/host";

/**
 * Creating a new institute from a preset (Phase 66, ADR-0071), by command only. It lives with the scripts because it
 * works without a signed-in person (the unchecked membership store), which the app itself never does.
 * (`npm run institute:create`): the
 * institute, its settings and branding, role templates, its first owner, one branch offering the preset's programs,
 * the current academic year, classes, sections and subjects, the preset's education switches and a profile saying
 * which preset (and version) it came from. Everything after that is ordinary data the owner edits on the screens.
 *
 * Safe to run again with the same input: it finishes an institute whose earlier run stopped half way, and refuses one
 * that is already complete.
 */
export const provisionSchema = z.object({
  slug: z
    .string()
    .trim()
    .regex(
      /^[a-z0-9]+(-[a-z0-9]+)*$/,
      "Use lowercase letters, digits and dashes.",
    )
    .min(2)
    .max(63),
  name: z.string().trim().min(2).max(120),
  presetKey: z.string().trim().min(2).max(40),
  domain: z
    .string()
    .trim()
    .nullish()
    .transform((v, ctx) => {
      if (!v) return null;
      const host = normalizeHost(v);
      if (!host || !host.includes(".")) {
        ctx.addIssue({
          code: "custom",
          message: "Enter a domain such as school.example.in.",
        });
        return z.NEVER;
      }
      return host;
    }),
  branchName: z.string().trim().min(1).max(80).default("Main branch"),
  /** The calendar year the current academic year starts in. */
  startYear: z.number().int().min(2000).max(2200),
  ownerUserId: z.string().uuid(),
});
export type ProvisionInput = z.input<typeof provisionSchema>;

export class ProvisionError extends Error {
  constructor(
    readonly code:
      "no_preset" | "already_created" | "slug_taken" | "domain_taken",
    message: string,
  ) {
    super(message);
    this.name = "ProvisionError";
  }
}

export type ProvisionResult = {
  tenantId: string;
  resumed: boolean;
  presetVersion: number;
  counts: {
    programs: number;
    classes: number;
    sections: number;
    subjects: number;
    features: number;
  };
};

export async function provisionInstitute(
  db: Database,
  input: ProvisionInput,
): Promise<ProvisionResult> {
  const data = provisionSchema.parse(input);
  const [preset] = await db
    .select()
    .from(schema.institutePresets)
    .where(eq(schema.institutePresets.key, data.presetKey));
  if (!preset)
    throw new ProvisionError(
      "no_preset",
      `No preset "${data.presetKey}". Load presets with npm run institute:presets.`,
    );
  const config = preset.config;
  const audit = (
    tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
    tenantId: string,
    action: string,
    resourceType: string,
    resourceId: string,
    newValues: Record<string, unknown> = {},
  ) =>
    writeAuditLog(tx, {
      tenantId,
      actorUserId: null,
      source: "script",
      action,
      resourceType,
      resourceId,
      newValues,
    });

  // 1. The institute itself (or the one an earlier run left unfinished).
  const { tenantId, resumed } = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: schema.tenants.id, name: schema.tenants.name })
      .from(schema.tenants)
      .where(eq(schema.tenants.slug, data.slug))
      .for("update");
    if (existing) {
      const [profile] = await tx
        .select({ tenantId: schema.instituteProfiles.tenantId })
        .from(schema.instituteProfiles)
        .where(eq(schema.instituteProfiles.tenantId, existing.id));
      if (profile)
        throw new ProvisionError(
          "already_created",
          `The institute "${data.slug}" is already set up. Nothing was changed.`,
        );
      if (existing.name !== data.name)
        throw new ProvisionError(
          "slug_taken",
          `The slug "${data.slug}" belongs to "${existing.name}". Choose another slug.`,
        );
      return { tenantId: existing.id, resumed: true };
    }
    if (data.domain) {
      const [taken] = await tx
        .select({ id: schema.tenants.id })
        .from(schema.tenants)
        .where(eq(schema.tenants.primaryDomain, data.domain));
      if (taken)
        throw new ProvisionError(
          "domain_taken",
          `The domain ${data.domain} already serves another institute.`,
        );
    }
    const [tenant] = await tx
      .insert(schema.tenants)
      .values({ slug: data.slug, name: data.name, primaryDomain: data.domain })
      .returning({ id: schema.tenants.id });
    const id = tenant!.id;
    await tx.insert(schema.tenantSettings).values({
      tenantId: id,
      defaultLanguage: config.defaultLanguage,
    });
    await tx
      .insert(schema.tenantBranding)
      .values({ tenantId: id, shortName: data.name.slice(0, 40) });
    await audit(tx, id, "institute.created", "tenant", id, {
      preset: preset.key,
      presetVersion: preset.version,
    });
    return { tenantId: id, resumed: false };
  });

  // 2. Roles and the first owner (each safe to repeat).
  await ensureRoleTemplates(db, tenantId);
  await bootstrapOwnerUnchecked(
    db,
    { tenantId, userId: data.ownerUserId },
    { userId: null, source: "script" },
  );

  // 3. Structure, switches and the profile, in one transaction.
  return db.transaction(async (tx) => {
    await tx
      .select({ id: schema.tenants.id })
      .from(schema.tenants)
      .where(eq(schema.tenants.id, tenantId))
      .for("update");
    const counts = {
      programs: 0,
      classes: 0,
      sections: 0,
      subjects: 0,
      features: 0,
    };

    let [branch] = await tx
      .select({ id: schema.branches.id })
      .from(schema.branches)
      .where(
        and(
          eq(schema.branches.tenantId, tenantId),
          eq(schema.branches.code, "main"),
        ),
      );
    if (!branch) {
      [branch] = await tx
        .insert(schema.branches)
        .values({ tenantId, code: "main", name: data.branchName })
        .returning({ id: schema.branches.id });
      await audit(tx, tenantId, "branch.created", "branch", branch!.id);
    }
    const branchId = branch!.id;

    let [year] = await tx
      .select({ id: schema.academicYears.id })
      .from(schema.academicYears)
      .where(
        and(
          eq(schema.academicYears.tenantId, tenantId),
          isNull(schema.academicYears.archivedAt),
        ),
      )
      .limit(1);
    if (!year) {
      [year] = await tx
        .insert(schema.academicYears)
        .values({
          tenantId,
          ...suggestAcademicYear(data.startYear, config.academicYearStartMonth),
        })
        .returning({ id: schema.academicYears.id });
      await audit(
        tx,
        tenantId,
        "academic_year.created",
        "academic_year",
        year!.id,
      );
    }

    for (const program of config.programs) {
      let [prog] = await tx
        .select({ id: schema.programs.id })
        .from(schema.programs)
        .where(
          and(
            eq(schema.programs.tenantId, tenantId),
            eq(schema.programs.code, program.code),
          ),
        );
      if (!prog) {
        [prog] = await tx
          .insert(schema.programs)
          .values({
            tenantId,
            code: program.code,
            name: program.name,
            academicModel: program.academicModel,
          })
          .returning({ id: schema.programs.id });
        await audit(tx, tenantId, "program.created", "program", prog!.id);
        counts.programs += 1;
      }
      let [pair] = await tx
        .select({ id: schema.branchPrograms.id })
        .from(schema.branchPrograms)
        .where(
          and(
            eq(schema.branchPrograms.tenantId, tenantId),
            eq(schema.branchPrograms.branchId, branchId),
            eq(schema.branchPrograms.programId, prog!.id),
          ),
        );
      if (!pair) {
        [pair] = await tx
          .insert(schema.branchPrograms)
          .values({ tenantId, branchId, programId: prog!.id })
          .returning({ id: schema.branchPrograms.id });
        await audit(
          tx,
          tenantId,
          "branch_program.offered",
          "branch_program",
          pair!.id,
        );
      }
      const pairId = pair!.id;

      const [anyClass] = await tx
        .select({ id: schema.schoolClasses.id })
        .from(schema.schoolClasses)
        .where(
          and(
            eq(schema.schoolClasses.tenantId, tenantId),
            eq(schema.schoolClasses.branchProgramId, pairId),
          ),
        )
        .limit(1);
      if (!anyClass)
        for (const [i, className] of program.classes.entries()) {
          const [klass] = await tx
            .insert(schema.schoolClasses)
            .values({
              tenantId,
              branchProgramId: pairId,
              branchId,
              name: className,
              sortOrder: i + 1,
            })
            .returning({ id: schema.schoolClasses.id });
          counts.classes += 1;
          for (const section of program.sections) {
            await tx.insert(schema.schoolSections).values({
              tenantId,
              branchProgramId: pairId,
              branchId,
              classId: klass!.id,
              academicYearId: year!.id,
              name: section,
            });
            counts.sections += 1;
          }
        }

      const [anySubject] = await tx
        .select({ id: schema.subjects.id })
        .from(schema.subjects)
        .where(
          and(
            eq(schema.subjects.tenantId, tenantId),
            eq(schema.subjects.branchProgramId, pairId),
          ),
        )
        .limit(1);
      if (!anySubject)
        for (const [i, subject] of program.subjects.entries()) {
          await tx.insert(schema.subjects).values({
            tenantId,
            branchProgramId: pairId,
            branchId,
            name: subject,
            sortOrder: i + 1,
          });
          counts.subjects += 1;
        }

      // Only on the run that made the subjects, so an owner's later changes are never overwritten.
      if (!anySubject && program.classSubjects) {
        const classRows = await tx
          .select()
          .from(schema.schoolClasses)
          .where(
            and(
              eq(schema.schoolClasses.tenantId, tenantId),
              eq(schema.schoolClasses.branchProgramId, pairId),
            ),
          );
        const subjectRows = await tx
          .select()
          .from(schema.subjects)
          .where(
            and(
              eq(schema.subjects.tenantId, tenantId),
              eq(schema.subjects.branchProgramId, pairId),
            ),
          );
        for (const klass of classRows) {
          const names = program.classSubjects[klass.name] ?? [];
          for (const subject of subjectRows)
            if (names.includes(subject.name))
              await tx.insert(schema.classSubjects).values({
                tenantId,
                classId: klass.id,
                subjectId: subject.id,
                branchProgramId: pairId,
                branchId,
              });
        }
      }
    }

    for (const key of config.features as FeatureFlagKey[]) {
      const inserted = await tx
        .insert(schema.instituteFeatureFlags)
        .values({
          tenantId,
          key,
          enabled: true,
          changedByUserId: data.ownerUserId,
        })
        .onConflictDoNothing()
        .returning({ key: schema.instituteFeatureFlags.key });
      if (inserted.length) {
        counts.features += 1;
        await audit(tx, tenantId, "feature_flag.changed", "tenant", tenantId, {
          key,
          enabled: true,
          preset: preset.key,
        });
      }
    }

    await tx.insert(schema.instituteProfiles).values({
      tenantId,
      presetKey: preset.key,
      presetVersion: preset.version,
      board: preset.board,
      languages: config.languages,
    });
    await audit(tx, tenantId, "institute.provisioned", "tenant", tenantId, {
      preset: preset.key,
      presetVersion: preset.version,
      ...counts,
    });
    return { tenantId, resumed, presetVersion: preset.version, counts };
  });
}
