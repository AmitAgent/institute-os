import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  REFLECTION_PROMPTS,
  type ReflectionPrompt,
} from "@/lib/db/schema/student-experience";
import { writeAuditLog } from "@/modules/audit";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";

/**
 * Student experience, the family side (Phase 72, ADR-0077). Kept apart from the staff code (and its AI imports) so the
 * portals stay light. Callers decide who the student is from the session; nothing here takes a student from a form.
 *
 * - Interests are voluntary: the student or a guardian adds and deletes them; they only vary the example prompt shown
 *   to the student, rotated by day so the same theme does not repeat on consecutive days. Nothing is withheld without
 *   them, and nothing is ever inferred.
 * - Reflections are voluntary, after the student's own handed-in try, worded for the activity's age band, never
 *   graded, and the student may delete them. Only the student and the class's teachers see them.
 */
export const EXPERIENCE_FLAG = "education.experience" as const;

const si = schema.studentInterests;
const sr = schema.studentReflections;
const idSchema = z.uuid();
export const MAX_INTERESTS = 8;

export class ExperienceError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "input" | "off" = "input",
  ) {
    super(message);
    this.name = "ExperienceError";
  }
}

export type FamilyActor = {
  tenantId: string;
  userId: string;
  requestId?: string | null;
  role: "student" | "guardian";
};

const audit = (
  db: Pick<Database, "insert">,
  actor: FamilyActor,
  action: string,
  resourceType: string,
  resourceId: string,
  values: Record<string, unknown> = {},
) =>
  writeAuditLog(db as never, {
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    source: "app",
    action,
    resourceType,
    resourceId,
    newValues: { by: actor.role, ...values },
    requestId: actor.requestId ?? null,
  });

async function on(db: Database, tenantId: string): Promise<boolean> {
  return isFeatureEnabled(db, tenantId, EXPERIENCE_FLAG);
}

// ------------------------------------------------------------------ interests

export type Interest = {
  id: string;
  interest: string;
  addedBy: "student" | "guardian";
};

export async function familyInterests(
  db: Database,
  tenantId: string,
  studentId: string,
): Promise<Interest[] | null> {
  if (!(await on(db, tenantId))) return null;
  return db
    .select({ id: si.id, interest: si.interest, addedBy: si.addedBy })
    .from(si)
    .where(and(eq(si.tenantId, tenantId), eq(si.studentId, studentId)))
    .orderBy(asc(si.createdAt), asc(si.id));
}

const interestSchema = z
  .string()
  .trim()
  .min(2, "Write an interest, like cricket or drawing.")
  .max(40, "Keep it to 40 characters.")
  .refine((v) => !/[@\d]{6,}|https?:/i.test(v), "Just a word or two, please.");

export async function addFamilyInterest(
  db: Database,
  actor: FamilyActor,
  studentId: string,
  interest: string,
): Promise<void> {
  if (!(await on(db, actor.tenantId)))
    throw new ExperienceError("Not switched on.", "off");
  const text = interestSchema.parse(interest);
  await db.transaction(async (tx) => {
    const [count] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(si)
      .where(and(eq(si.tenantId, actor.tenantId), eq(si.studentId, studentId)));
    if ((count?.n ?? 0) >= MAX_INTERESTS)
      throw new ExperienceError(
        `Up to ${MAX_INTERESTS} interests. Delete one first.`,
      );
    const [row] = await tx
      .insert(si)
      .values({
        tenantId: actor.tenantId,
        studentId,
        interest: text,
        addedBy: actor.role,
        addedByUserId: actor.userId,
      })
      .onConflictDoNothing()
      .returning({ id: si.id });
    // The interest itself stays out of the audit log: only that one was added.
    if (row)
      await audit(tx, actor, "student_interest.added", "student", studentId);
  });
}

export async function deleteFamilyInterest(
  db: Database,
  actor: FamilyActor,
  studentId: string,
  interestId: string,
): Promise<void> {
  if (!idSchema.safeParse(interestId).success) return;
  await db.transaction(async (tx) => {
    const gone = await tx
      .delete(si)
      .where(
        and(
          eq(si.tenantId, actor.tenantId),
          eq(si.studentId, studentId),
          eq(si.id, interestId),
        ),
      )
      .returning({ id: si.id });
    if (gone.length)
      await audit(tx, actor, "student_interest.deleted", "student", studentId);
  });
}

/**
 * Which interest to use for today's example prompt: rotates by day, so with two or more interests no theme repeats on
 * consecutive days. With none, there is no prompt and nothing else changes.
 */
export function interestForDay(
  interests: readonly string[],
  isoDay: string,
): string | null {
  if (!interests.length) return null;
  const day = Math.floor(Date.parse(`${isoDay}T00:00:00Z`) / 86_400_000);
  return interests[
    ((day % interests.length) + interests.length) % interests.length
  ]!;
}

// ---------------------------------------------------------------- reflections

/** Early years and the youngest primary children get two short prompts; everyone else three. */
export function reflectionPromptsFor(
  bandMaxAge: number | null,
): ReflectionPrompt[] {
  return bandMaxAge !== null && bandMaxAge <= 7
    ? ["easy", "tricky"]
    : [...REFLECTION_PROMPTS];
}

export type Reflection = {
  prompts: ReflectionPrompt[];
  answers: Partial<Record<ReflectionPrompt, string>> | null;
};

async function ownSubmitted(
  db: Pick<Database, "select">,
  tenantId: string,
  studentId: string,
  attemptId: string,
) {
  if (!idSchema.safeParse(attemptId).success) return null;
  const a = schema.studentAttempts;
  const act = schema.learningActivities;
  const band = schema.ageBands;
  const [row] = await db
    .select({
      id: a.id,
      enrollmentId: a.enrollmentId,
      activityId: a.activityId,
      status: a.status,
      maxAge: band.maxAge,
    })
    .from(a)
    .innerJoin(act, and(eq(act.tenantId, a.tenantId), eq(act.id, a.activityId)))
    .leftJoin(
      band,
      and(eq(band.tenantId, act.tenantId), eq(band.id, act.bandId)),
    )
    .where(
      and(
        eq(a.tenantId, tenantId),
        eq(a.id, attemptId),
        eq(a.studentId, studentId),
      ),
    );
  return row ?? null;
}

/** The reflection prompts for the student's own handed-in try, and what they wrote, if anything. */
export async function myReflection(
  db: Database,
  tenantId: string,
  studentId: string,
  attemptId: string,
): Promise<Reflection | null> {
  if (!(await on(db, tenantId))) return null;
  const attempt = await ownSubmitted(db, tenantId, studentId, attemptId);
  if (!attempt || attempt.status !== "submitted") return null;
  const [row] = await db
    .select({ answers: sr.answers })
    .from(sr)
    .where(and(eq(sr.tenantId, tenantId), eq(sr.attemptId, attemptId)));
  return {
    prompts: reflectionPromptsFor(attempt.maxAge),
    answers: row?.answers ?? null,
  };
}

const answerSchema = z
  .string()
  .trim()
  .max(300, "Keep each answer to 300 characters.");

export async function writeReflection(
  db: Database,
  actor: FamilyActor,
  studentId: string,
  attemptId: string,
  input: Partial<Record<ReflectionPrompt, string>>,
): Promise<void> {
  if (!(await on(db, actor.tenantId)))
    throw new ExperienceError("Not switched on.", "off");
  const attempt = await ownSubmitted(db, actor.tenantId, studentId, attemptId);
  if (!attempt || attempt.status !== "submitted")
    throw new ExperienceError("Not found.", "not_found");
  const answers: Partial<Record<ReflectionPrompt, string>> = {};
  for (const k of reflectionPromptsFor(attempt.maxAge)) {
    const v = answerSchema.parse(input[k] ?? "");
    if (v) answers[k] = v;
  }
  if (!Object.keys(answers).length)
    throw new ExperienceError(
      "Write something, or just leave it: it is up to you.",
    );
  await db.transaction(async (tx) => {
    await tx
      .delete(sr)
      .where(and(eq(sr.tenantId, actor.tenantId), eq(sr.attemptId, attemptId)));
    await tx.insert(sr).values({
      tenantId: actor.tenantId,
      studentId,
      enrollmentId: attempt.enrollmentId,
      attemptId,
      activityId: attempt.activityId,
      answers,
    });
    await audit(
      tx,
      actor,
      "student_reflection.written",
      "student_attempt",
      attemptId,
    );
  });
}

export async function deleteReflection(
  db: Database,
  actor: FamilyActor,
  studentId: string,
  attemptId: string,
): Promise<void> {
  if (!idSchema.safeParse(attemptId).success) return;
  await db.transaction(async (tx) => {
    const gone = await tx
      .delete(sr)
      .where(
        and(
          eq(sr.tenantId, actor.tenantId),
          eq(sr.studentId, studentId),
          eq(sr.attemptId, attemptId),
        ),
      )
      .returning({ id: sr.id });
    if (gone.length)
      await audit(
        tx,
        actor,
        "student_reflection.deleted",
        "student_attempt",
        attemptId,
      );
  });
}
