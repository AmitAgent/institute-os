import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  ONBOARDING_CONFIRM_STEPS,
  type OnboardingConfirmStep,
} from "@/lib/db/schema/growth";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCanAcrossAllBranches,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";

/**
 * Getting started (Phase 66, ADR-0071): the owner's checklist for a new institute. Each step is worked out from the
 * institute's own records and links to the screen that does it; the two the system cannot see (backups restored in a
 * drill, staff trained) are confirmed by the owner with a note. Owner only (`features.manage`).
 */
export const ONBOARDING_STEPS = [
  "structure",
  "staff",
  "students",
  "timetable",
  "syllabus",
  "parent_channels",
  "backups",
  "training",
] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export const ONBOARDING_LINKS: Record<OnboardingStep, string> = {
  structure: "/admin/academics",
  staff: "/admin/staff",
  students: "/admin/students/import",
  timetable: "/admin/timetable",
  syllabus: "/admin/timetable/syllabus",
  parent_channels: "/admin/messages",
  backups: "/admin/onboarding#backups",
  training: "/admin/onboarding#training",
};

export type OnboardingView = {
  profile: {
    presetKey: string;
    presetName: string;
    presetVersion: number;
    board: string;
    languages: string[];
  } | null;
  steps: {
    step: OnboardingStep;
    done: boolean;
    /** What was counted, for the line under the step. */
    count: number | null;
    confirmation: { note: string; by: string; at: Date } | null;
  }[];
  doneCount: number;
};

export async function getOnboarding(
  db: Database,
  context: AccessContext,
): Promise<OnboardingView> {
  assertCanAcrossAllBranches(context, "features.manage");
  const t = context.tenantId;
  const counts = await db.execute<{
    classes: number;
    subjects: number;
    staff: number;
    students: number;
    slots: number;
    units: number;
    guardians: number;
    channels: number;
  }>(sql`select
      ((select count(*) from school_classes where tenant_id = ${t} and archived_at is null)
        + (select count(*) from coaching_batches where tenant_id = ${t}))::int as classes,
      (select count(*) from subjects where tenant_id = ${t} and archived_at is null)::int as subjects,
      (select count(*) from staff where tenant_id = ${t} and employment_status = 'active')::int as staff,
      (select count(*) from students where tenant_id = ${t})::int as students,
      (select count(*) from timetable_slots where tenant_id = ${t} and status = 'published')::int as slots,
      (select count(*) from syllabus_units where tenant_id = ${t})::int as units,
      (select count(*) from guardians where tenant_id = ${t})::int as guardians,
      (select count(*) from notification_event_channels where tenant_id = ${t} and enabled)::int as channels`);
  const c = counts.rows[0]!;

  const [profile] = await db
    .select({
      presetKey: schema.instituteProfiles.presetKey,
      presetName: schema.institutePresets.name,
      presetVersion: schema.instituteProfiles.presetVersion,
      board: schema.instituteProfiles.board,
      languages: schema.instituteProfiles.languages,
    })
    .from(schema.instituteProfiles)
    .innerJoin(
      schema.institutePresets,
      eq(schema.institutePresets.key, schema.instituteProfiles.presetKey),
    )
    .where(eq(schema.instituteProfiles.tenantId, t));

  const oc = schema.onboardingConfirmations;
  const confirmations = await db
    .selectDistinctOn([oc.step], {
      step: oc.step,
      note: oc.note,
      at: oc.createdAt,
      by: schema.users.name,
    })
    .from(oc)
    .innerJoin(schema.users, eq(schema.users.id, oc.confirmedByUserId))
    .where(eq(oc.tenantId, t))
    .orderBy(oc.step, desc(oc.createdAt));
  const confirmed = new Map(confirmations.map((r) => [r.step, r]));

  const computed: Record<
    Exclude<OnboardingStep, OnboardingConfirmStep>,
    [boolean, number]
  > = {
    structure: [c.classes > 0 && c.subjects > 0, c.classes],
    // The owner's own staff record does not make a staff room.
    staff: [c.staff >= 2, c.staff],
    students: [c.students > 0, c.students],
    timetable: [c.slots > 0, c.slots],
    syllabus: [c.units > 0, c.units],
    parent_channels: [c.guardians > 0 && c.channels > 0, c.guardians],
  };
  const steps = ONBOARDING_STEPS.map((step) => {
    if ((ONBOARDING_CONFIRM_STEPS as readonly string[]).includes(step)) {
      const row = confirmed.get(step as OnboardingConfirmStep);
      return {
        step,
        done: Boolean(row),
        count: null,
        confirmation: row ? { note: row.note, by: row.by, at: row.at } : null,
      };
    }
    const [done, count] =
      computed[step as Exclude<OnboardingStep, OnboardingConfirmStep>];
    return { step, done, count, confirmation: null };
  });
  return {
    profile: profile ?? null,
    steps,
    doneCount: steps.filter((s) => s.done).length,
  };
}

export const confirmSchema = z.object({
  step: z.enum(ONBOARDING_CONFIRM_STEPS),
  note: z
    .string()
    .trim()
    .min(
      5,
      "Say what was done and when, for example: restore drill on 20 Dec passed.",
    )
    .max(300, "Keep the note to 300 characters."),
});

export async function confirmOnboardingStep(
  db: Database,
  context: AccessContext,
  input: z.input<typeof confirmSchema>,
): Promise<void> {
  assertCanAcrossAllBranches(context, "features.manage");
  const data = confirmSchema.parse(input);
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.onboardingConfirmations)
      .values({
        tenantId: context.tenantId,
        step: data.step,
        note: data.note,
        confirmedByUserId: context.userId,
      })
      .returning({ id: schema.onboardingConfirmations.id });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "onboarding.confirmed",
      resourceType: "onboarding_confirmation",
      resourceId: row!.id,
      newValues: { step: data.step },
      requestId: context.requestId ?? null,
    });
  });
}

/** For the Command Centre and the admin home: how many steps are left, or null when the person cannot see it. */
export async function onboardingLeft(
  db: Database,
  context: AccessContext,
): Promise<number | null> {
  if (!can(context, "features.manage")) return null;
  const view = await getOnboarding(db, context);
  return view.steps.length - view.doneCount;
}
