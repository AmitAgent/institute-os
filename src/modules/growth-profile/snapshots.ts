import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type {
  GrowthDimensionKey,
  GrowthEvidenceKind,
  GrowthEvidenceRef,
  GrowthSnapshotStatus,
} from "@/lib/db/schema";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { staffMayFollowStudent } from "@/modules/continuity/history";
import { can, type AccessContext } from "@/modules/identity-access/policy";
import {
  assertFeature,
  isFeatureEnabled,
} from "@/modules/operations/feature-flags";
import { institutionToday } from "@/modules/staff";
import { GrowthError } from "./errors";
import { GROWTH_FLAG } from "./rubrics";

/**
 * Growth snapshots (Phase 70, ADR-0075). A teacher of the student (or a reviewer in the branch) starts a snapshot for
 * a period and a rubric, writes a descriptive note per dimension from the student's own recorded evidence in that
 * period, and confirms it. Every save is a new version; a confirmed snapshot is corrected by saving again with a
 * reason, and the corrected version is the one shown. Families see only confirmed snapshots.
 */
const sn = schema.growthSnapshots;
const sv = schema.growthSnapshotVersions;
const se = schema.growthSnapshotEntries;
const gr = schema.growthRubrics;
const gd = schema.growthDimensions;
const idSchema = z.uuid();

const audit = (
  db: DbExecutor,
  context: AccessContext,
  action: string,
  id: string,
  values: Record<string, unknown> = {},
) =>
  writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action,
    resourceType: "growth_snapshot",
    resourceId: id,
    newValues: values,
    requestId: context.requestId ?? null,
  });

async function guard(db: Database, context: AccessContext) {
  if (!can(context, "growth.record"))
    throw new GrowthError("Not found.", "not_found");
  await assertFeature(db, context.tenantId, GROWTH_FLAG);
}

/** The snapshot, if this person may write about its student now. */
async function writable(
  db: Database,
  context: AccessContext,
  snapshotId: string,
) {
  if (!idSchema.safeParse(snapshotId).success)
    throw new GrowthError("Not found.", "not_found");
  const [row] = await db
    .select()
    .from(sn)
    .where(and(eq(sn.tenantId, context.tenantId), eq(sn.id, snapshotId)));
  if (!row) throw new GrowthError("Not found.", "not_found");
  const follow = await staffMayFollowStudent(db, context, row.studentId);
  if (!follow || !follow.enrollments.some((e) => e.id === row.enrollmentId))
    throw new GrowthError("Not found.", "not_found");
  return row;
}

export const startSchema = z.object({
  studentId: z.string(),
  rubricId: z.string(),
  periodStart: z.iso.date("Enter the start date."),
  periodEnd: z.iso.date("Enter the end date."),
});

export async function startSnapshot(
  db: Database,
  context: AccessContext,
  input: z.input<typeof startSchema>,
): Promise<{ id: string }> {
  await guard(db, context);
  const data = startSchema.parse(input);
  if (data.periodEnd < data.periodStart)
    throw new GrowthError("The period ends before it starts.");
  const today = await institutionToday(db, context.tenantId);
  if (data.periodStart > today)
    throw new GrowthError("The period cannot start in the future.");
  const follow = await staffMayFollowStudent(db, context, data.studentId);
  if (!follow) throw new GrowthError("Not found.", "not_found");
  const enrollment =
    follow.enrollments.find((e) => e.status === "active") ??
    follow.enrollments[0]!;
  if (!idSchema.safeParse(data.rubricId).success)
    throw new GrowthError("Choose a rubric.");
  const [rubric] = await db
    .select({ id: gr.id })
    .from(gr)
    .where(
      and(
        eq(gr.tenantId, context.tenantId),
        eq(gr.id, data.rubricId),
        eq(gr.archived, false),
      ),
    );
  if (!rubric) throw new GrowthError("Choose a rubric.");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(sn)
      .values({
        tenantId: context.tenantId,
        studentId: data.studentId,
        enrollmentId: enrollment.id,
        rubricId: rubric.id,
        periodStart: data.periodStart,
        periodEnd: data.periodEnd,
        createdByUserId: context.userId,
      })
      .onConflictDoNothing()
      .returning({ id: sn.id });
    if (!row)
      throw new GrowthError(
        "There is already a profile for this student and period.",
        "state",
      );
    await audit(tx, context, "growth.snapshot_started", row.id, {
      rubric: rubric.id,
      from: data.periodStart,
      to: data.periodEnd,
    });
    return { id: row.id };
  });
}

export type EvidenceChoice = GrowthEvidenceRef & { on: string; label: string };

/** The student's own recorded evidence inside the snapshot's period (staff wording). */
async function evidenceInPeriod(
  db: Database,
  tenantId: string,
  studentId: string,
  from: string,
  to: string,
): Promise<EvidenceChoice[]> {
  const ob = schema.teacherObservations;
  const ae = schema.assessmentEvidence;
  const co = schema.concepts;
  const rec = schema.studentActivityRecords;
  const li = schema.learningItems;
  const at = schema.studentAttempts;
  const la = schema.learningActivities;
  const day = (column: unknown) =>
    sql<string>`to_char((${column} at time zone coalesce((select timezone from tenant_settings where tenant_id = ${tenantId}), 'UTC'))::date, 'YYYY-MM-DD')`;
  const [observations, assessments, activities, attempts] = await Promise.all([
    db
      .select({
        id: ob.id,
        on: ob.observedOn,
        note: ob.note,
        context: ob.context,
      })
      .from(ob)
      .where(
        and(
          eq(ob.tenantId, tenantId),
          eq(ob.studentId, studentId),
          isNull(ob.withdrawnAt),
          gte(ob.observedOn, from),
          lte(ob.observedOn, to),
        ),
      ),
    db
      .select({
        id: ae.id,
        on: day(ae.recordedAt),
        concept: co.title,
        type: ae.evidenceType,
        result: ae.result,
      })
      .from(ae)
      .innerJoin(co, and(eq(co.tenantId, ae.tenantId), eq(co.id, ae.conceptId)))
      .where(
        and(
          eq(ae.tenantId, tenantId),
          eq(ae.studentId, studentId),
          isNull(ae.withdrawnAt),
          sql`${ae.observationId} is null`,
          sql`${day(ae.recordedAt)} between ${from} and ${to}`,
        ),
      ),
    db
      .select({
        id: rec.id,
        on: rec.assignedOn,
        title: sql<string>`coalesce(${li.title}, ${rec.title})`,
        status: rec.status,
      })
      .from(rec)
      .leftJoin(
        li,
        and(eq(li.tenantId, rec.tenantId), eq(li.id, rec.learningItemId)),
      )
      .where(
        and(
          eq(rec.tenantId, tenantId),
          eq(rec.studentId, studentId),
          gte(rec.assignedOn, from),
          lte(rec.assignedOn, to),
        ),
      ),
    db
      .select({ id: at.id, on: day(at.startedAt), title: la.title })
      .from(at)
      .innerJoin(
        la,
        and(eq(la.tenantId, at.tenantId), eq(la.id, at.activityId)),
      )
      .where(
        and(
          eq(at.tenantId, tenantId),
          eq(at.studentId, studentId),
          eq(at.status, "submitted"),
          sql`${day(at.startedAt)} between ${from} and ${to}`,
        ),
      ),
  ]);
  const choices: EvidenceChoice[] = [
    ...observations.map((o) => ({
      kind: "observation" as const,
      id: o.id,
      on: o.on,
      label: o.context ? `${o.note} (${o.context})` : o.note,
    })),
    ...assessments.map((a) => ({
      kind: "assessment" as const,
      id: a.id,
      on: a.on,
      label: `${a.concept}: ${a.result.replace(/_/g, " ")} (${a.type.replace(/_/g, " ")})`,
    })),
    ...activities.map((a) => ({
      kind: "activity" as const,
      id: a.id,
      on: a.on,
      label: `${a.title}: ${a.status.replace(/_/g, " ")}`,
    })),
    ...attempts.map((a) => ({
      kind: "attempt" as const,
      id: a.id,
      on: a.on,
      label: a.title,
    })),
  ];
  return choices.sort((a, b) =>
    a.on === b.on ? a.kind.localeCompare(b.kind) : a.on < b.on ? 1 : -1,
  );
}

const refSchema = z.object({
  kind: z.enum(["observation", "assessment", "activity", "attempt"]),
  id: z.uuid(),
});
const note = z
  .string()
  .transform((v) => v.trim().replace(/\s+/g, " "))
  .pipe(z.string().max(400, "Keep each note to 400 characters."));

export const saveSchema = z.object({
  snapshotId: z.string(),
  summary: z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().max(1200, "Keep the summary to 1200 characters.")),
  entries: z
    .array(
      z.object({
        dimensionId: z.uuid(),
        note,
        level: z.string().nullable().default(null),
        evidence: z.array(refSchema).max(20).default([]),
      }),
    )
    .max(8),
  /** Needed to correct a confirmed profile. */
  reason: z
    .string()
    .transform((v) => v.trim())
    .pipe(z.string().max(300))
    .default(""),
});

/**
 * Saves a new version. Each note needs evidence from the student's own work in the period, and evidence needs a note
 * saying what it shows. A dimension with no evidence is "not enough evidence yet": no note, no level.
 */
export async function saveSnapshot(
  db: Database,
  context: AccessContext,
  input: z.input<typeof saveSchema>,
): Promise<{ version: number }> {
  await guard(db, context);
  const data = saveSchema.parse(input);
  const snap = await writable(db, context, data.snapshotId);
  if (snap.status === "teacher_confirmed" && data.reason.length < 3)
    throw new GrowthError("Say what you are correcting.");
  const [rubric] = await db
    .select({ levels: gr.levels })
    .from(gr)
    .where(and(eq(gr.tenantId, context.tenantId), eq(gr.id, snap.rubricId)));
  const dims = new Set(
    (
      await db
        .select({ id: gd.id })
        .from(gd)
        .where(
          and(
            eq(gd.tenantId, context.tenantId),
            eq(gd.rubricId, snap.rubricId),
          ),
        )
    ).map((d) => d.id),
  );
  const allowed = new Set(
    (
      await evidenceInPeriod(
        db,
        context.tenantId,
        snap.studentId,
        snap.periodStart,
        snap.periodEnd,
      )
    ).map((c) => `${c.kind}:${c.id}`),
  );
  const seen = new Set<string>();
  for (const entry of data.entries) {
    if (!dims.has(entry.dimensionId) || seen.has(entry.dimensionId))
      throw new GrowthError("A dimension does not belong to this rubric.");
    seen.add(entry.dimensionId);
    if (entry.level !== null && !rubric!.levels.includes(entry.level))
      throw new GrowthError(
        rubric!.levels.length
          ? "Choose one of the rubric's levels."
          : "This stage has no levels: describe what you saw.",
      );
    for (const ref of entry.evidence)
      if (!allowed.has(`${ref.kind}:${ref.id}`))
        throw new GrowthError(
          "Use only this student's own evidence from the period.",
        );
    if (entry.evidence.length === 0 && (entry.note || entry.level))
      throw new GrowthError(
        "Pick the evidence behind each note, or leave it as not enough evidence yet.",
      );
    if (entry.evidence.length > 0 && !entry.note)
      throw new GrowthError("Say what the evidence shows.");
  }
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ version: sn.version, status: sn.status })
      .from(sn)
      .where(and(eq(sn.tenantId, context.tenantId), eq(sn.id, snap.id)))
      .for("update");
    const version = locked!.version + 1;
    await tx.insert(sv).values({
      tenantId: context.tenantId,
      snapshotId: snap.id,
      version,
      summary: data.summary,
      changeReason: data.reason || null,
      savedByUserId: context.userId,
    });
    if (data.entries.length)
      await tx.insert(se).values(
        data.entries.map((e) => ({
          tenantId: context.tenantId,
          snapshotId: snap.id,
          version,
          dimensionId: e.dimensionId,
          note: e.evidence.length ? e.note : "",
          level: e.evidence.length ? e.level : null,
          evidence: e.evidence as GrowthEvidenceRef[],
        })),
      );
    const confirmed = locked!.status === "teacher_confirmed";
    await tx
      .update(sn)
      .set({
        version,
        // A correction is confirmed by the teacher who makes it.
        ...(confirmed
          ? { confirmedByUserId: context.userId, confirmedAt: new Date() }
          : {}),
      })
      .where(and(eq(sn.tenantId, context.tenantId), eq(sn.id, snap.id)));
    await audit(
      tx,
      context,
      confirmed ? "growth.snapshot_corrected" : "growth.snapshot_saved",
      snap.id,
      { version, entries: data.entries.length },
    );
    return { version };
  });
}

export async function confirmSnapshot(
  db: Database,
  context: AccessContext,
  snapshotId: string,
): Promise<void> {
  await guard(db, context);
  const snap = await writable(db, context, snapshotId);
  if (snap.status === "teacher_confirmed") return;
  if (snap.version === 0)
    throw new GrowthError("Save the profile before confirming it.", "state");
  await db.transaction(async (tx) => {
    await tx
      .update(sn)
      .set({
        status: "teacher_confirmed",
        confirmedByUserId: context.userId,
        confirmedAt: new Date(),
      })
      .where(
        and(
          eq(sn.tenantId, context.tenantId),
          eq(sn.id, snap.id),
          eq(sn.status, "draft"),
        ),
      );
    await audit(tx, context, "growth.snapshot_confirmed", snap.id, {
      version: snap.version,
    });
  });
}

export type DimensionView = {
  dimensionId: string;
  key: GrowthDimensionKey;
  name: string;
  meaning: string;
  evidenceHint: string;
  /** False: "not enough evidence yet". */
  enoughEvidence: boolean;
  note: string;
  level: string | null;
  evidence: {
    kind: GrowthEvidenceKind;
    id: string;
    on: string | null;
    label: string | null;
  }[];
  /** The same dimension in this student's previous confirmed snapshot, if any. */
  earlier: { periodEnd: string; note: string; level: string | null } | null;
};

export type SnapshotView = {
  id: string;
  studentId: string;
  fullName: string;
  rubric: { id: string; name: string; appliesTo: string; levels: string[] };
  periodStart: string;
  periodEnd: string;
  status: GrowthSnapshotStatus;
  version: number;
  summary: string;
  dimensions: DimensionView[];
  versions: { version: number; reason: string | null; savedAt: Date }[];
};

/** Builds the view of one version; `staff` adds evidence wording, `canEdit` comes from the caller. */
async function buildView(
  db: Database,
  tenantId: string,
  snap: typeof sn.$inferSelect,
  fullName: string,
  staff: boolean,
): Promise<SnapshotView> {
  const [rubric] = await db
    .select()
    .from(gr)
    .where(and(eq(gr.tenantId, tenantId), eq(gr.id, snap.rubricId)));
  const dims = await db
    .select()
    .from(gd)
    .where(and(eq(gd.tenantId, tenantId), eq(gd.rubricId, snap.rubricId)))
    .orderBy(asc(gd.position));
  const [entries, versions] = await Promise.all([
    snap.version
      ? db
          .select()
          .from(se)
          .where(
            and(
              eq(se.tenantId, tenantId),
              eq(se.snapshotId, snap.id),
              eq(se.version, snap.version),
            ),
          )
      : Promise.resolve([]),
    db
      .select({
        version: sv.version,
        summary: sv.summary,
        reason: sv.changeReason,
        savedAt: sv.createdAt,
      })
      .from(sv)
      .where(and(eq(sv.tenantId, tenantId), eq(sv.snapshotId, snap.id)))
      .orderBy(desc(sv.version)),
  ]);
  // The student's own previous confirmed snapshot (never anyone else's).
  const [previous] = await db
    .select()
    .from(sn)
    .where(
      and(
        eq(sn.tenantId, tenantId),
        eq(sn.studentId, snap.studentId),
        eq(sn.status, "teacher_confirmed"),
        sql`${sn.periodEnd} < ${snap.periodStart}`,
      ),
    )
    .orderBy(desc(sn.periodEnd))
    .limit(1);
  const earlierByKey = new Map<
    string,
    { note: string; level: string | null }
  >();
  if (previous) {
    const rows = await db
      .select({
        key: gd.key,
        note: se.note,
        level: se.level,
        evidence: se.evidence,
      })
      .from(se)
      .innerJoin(
        gd,
        and(eq(gd.tenantId, se.tenantId), eq(gd.id, se.dimensionId)),
      )
      .where(
        and(
          eq(se.tenantId, tenantId),
          eq(se.snapshotId, previous.id),
          eq(se.version, previous.version),
        ),
      );
    for (const r of rows)
      if (r.evidence.length)
        earlierByKey.set(r.key, { note: r.note, level: r.level });
  }
  const labels = new Map<string, { on: string; label: string }>();
  if (staff)
    for (const c of await evidenceInPeriod(
      db,
      tenantId,
      snap.studentId,
      snap.periodStart,
      snap.periodEnd,
    ))
      labels.set(`${c.kind}:${c.id}`, { on: c.on, label: c.label });
  const byDim = new Map(entries.map((e) => [e.dimensionId, e]));
  return {
    id: snap.id,
    studentId: snap.studentId,
    fullName,
    rubric: {
      id: rubric!.id,
      name: rubric!.name,
      appliesTo: rubric!.appliesTo,
      levels: rubric!.levels,
    },
    periodStart: snap.periodStart,
    periodEnd: snap.periodEnd,
    status: snap.status,
    version: snap.version,
    summary: versions.find((v) => v.version === snap.version)?.summary ?? "",
    dimensions: dims.map((d) => {
      const e = byDim.get(d.id);
      const earlier = earlierByKey.get(d.key);
      return {
        dimensionId: d.id,
        key: d.key,
        name: d.name,
        meaning: d.meaning,
        evidenceHint: d.evidenceHint,
        enoughEvidence: !!e && e.evidence.length > 0,
        note: e?.note ?? "",
        level: e?.level ?? null,
        evidence: (e?.evidence ?? []).map((ref) => {
          const l = labels.get(`${ref.kind}:${ref.id}`);
          return {
            kind: ref.kind,
            id: ref.id,
            on: l?.on ?? null,
            label: l?.label ?? null,
          };
        }),
        earlier:
          earlier && previous
            ? { periodEnd: previous.periodEnd, ...earlier }
            : null,
      };
    }),
    versions: versions.map((v) => ({
      version: v.version,
      reason: v.reason,
      savedAt: v.savedAt,
    })),
  };
}

/** Staff view of one snapshot, with the evidence choices for editing. */
export async function getSnapshot(
  db: Database,
  context: AccessContext,
  snapshotId: string,
): Promise<{ view: SnapshotView; choices: EvidenceChoice[] } | null> {
  if (!can(context, "growth.record")) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, GROWTH_FLAG))) return null;
  let snap;
  try {
    snap = await writable(db, context, snapshotId);
  } catch {
    return null;
  }
  const [student] = await db
    .select({ fullName: schema.students.fullName })
    .from(schema.students)
    .where(
      and(
        eq(schema.students.tenantId, context.tenantId),
        eq(schema.students.id, snap.studentId),
      ),
    );
  const [view, choices] = await Promise.all([
    buildView(db, context.tenantId, snap, student!.fullName, true),
    evidenceInPeriod(
      db,
      context.tenantId,
      snap.studentId,
      snap.periodStart,
      snap.periodEnd,
    ),
  ]);
  return { view, choices };
}

export type SnapshotSummary = {
  id: string;
  periodStart: string;
  periodEnd: string;
  status: GrowthSnapshotStatus;
  rubricName: string;
};

/** Staff: a student's snapshots, newest first. */
export async function listStudentSnapshots(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<{ fullName: string; snapshots: SnapshotSummary[] } | null> {
  if (!can(context, "growth.record")) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, GROWTH_FLAG))) return null;
  const follow = await staffMayFollowStudent(db, context, studentId);
  if (!follow) return null;
  const snapshots = await db
    .select({
      id: sn.id,
      periodStart: sn.periodStart,
      periodEnd: sn.periodEnd,
      status: sn.status,
      rubricName: gr.name,
    })
    .from(sn)
    .innerJoin(gr, and(eq(gr.tenantId, sn.tenantId), eq(gr.id, sn.rubricId)))
    .where(
      and(
        eq(sn.tenantId, context.tenantId),
        eq(sn.studentId, studentId),
        inArray(
          sn.enrollmentId,
          follow.enrollments.map((e) => e.id),
        ),
      ),
    )
    .orderBy(desc(sn.periodEnd));
  return { fullName: follow.fullName, snapshots };
}

/**
 * The family's or the student's own view: confirmed snapshots only, newest first; evidence named by kind and date,
 * never staff wording. NOT permission-checked: the portals decide who the student is.
 */
export async function familyGrowth(
  db: Database,
  tenantId: string,
  studentId: string,
): Promise<SnapshotView[] | null> {
  if (!(await isFeatureEnabled(db, tenantId, GROWTH_FLAG))) return null;
  if (!idSchema.safeParse(studentId).success) return null;
  const [student] = await db
    .select({ fullName: schema.students.fullName })
    .from(schema.students)
    .where(
      and(
        eq(schema.students.tenantId, tenantId),
        eq(schema.students.id, studentId),
      ),
    );
  if (!student) return null;
  const rows = await db
    .select()
    .from(sn)
    .where(
      and(
        eq(sn.tenantId, tenantId),
        eq(sn.studentId, studentId),
        eq(sn.status, "teacher_confirmed"),
      ),
    )
    .orderBy(desc(sn.periodEnd));
  const views: SnapshotView[] = [];
  for (const row of rows) {
    const view = await buildView(db, tenantId, row, student.fullName, false);
    const dates = await evidenceDates(db, tenantId, studentId, view);
    views.push({
      ...view,
      versions: [],
      dimensions: view.dimensions.map((d) => ({
        ...d,
        meaning: d.meaning,
        evidence: d.evidence.map((e) => ({
          kind: e.kind,
          id: e.id,
          on: dates.get(`${e.kind}:${e.id}`) ?? null,
          label: null,
        })),
      })),
    });
  }
  return views;
}

/** The date of each piece of evidence, for families (no wording). */
async function evidenceDates(
  db: Database,
  tenantId: string,
  studentId: string,
  view: SnapshotView,
): Promise<Map<string, string>> {
  const all = await evidenceInPeriod(
    db,
    tenantId,
    studentId,
    view.periodStart,
    view.periodEnd,
  );
  return new Map(all.map((c) => [`${c.kind}:${c.id}`, c.on]));
}
