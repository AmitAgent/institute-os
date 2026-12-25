import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type {
  AttemptOutcome,
  AttemptSource,
  AttemptStatus,
} from "@/lib/db/schema/practice";
import { loadAttendanceGroup } from "@/modules/attendance/sessions";
import type { ReflectionPrompt } from "@/lib/db/schema/student-experience";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  assertFeature,
  isFeatureEnabled,
} from "@/modules/operations/feature-flags";
import { canTeachGroup } from "@/modules/staff";
import { parseTimetableGroupKey, timetableGroupKey } from "@/modules/timetable";
import {
  isConstructiveFeedback,
  type ActivityContent,
  type Question,
} from "./activity-content";
import { recordPracticeEvidence } from "./practice-evidence";
import {
  checkAnswer,
  encouragement,
  ResponseInputError,
  validateResponse,
  type CheckOutcome,
} from "./practice-check";

/**
 * Student practice and constructive feedback (Phase 62, ADR-0067).
 *
 * A student (or a guardian helping a young child) works through a published question activity one question at a time.
 * Every answer is saved as it is given. The server checks it against the teacher-reviewed answer, which never reaches
 * the browser while practising, and shows only words from three places: the feedback the teacher reviewed for that
 * question, the fixed encouragement bank, or a named teacher. Nothing here uses AI. Nothing ranks or compares children:
 * every figure is about one child's own attempt.
 *
 * Callers decide who the child is (`whoAmI` for a student, `getMyChild` for a guardian) and pass `PracticeSubject`; the
 * services then never trust a student, enrollment or attempt id from the browser beyond looking it up inside that
 * subject.
 */
export { ResponseInputError } from "./practice-check";

export class PracticeNotFoundError extends Error {
  constructor() {
    super(
      "That practice was not found, or it is not available to you right now.",
    );
    this.name = "PracticeNotFoundError";
  }
}
export class PracticeStateError extends Error {
  constructor(
    message: string,
    readonly code: "handed" | "blank" | "busy" = "busy",
  ) {
    super(message);
    this.name = "PracticeStateError";
  }
}

const att = schema.studentAttempts;
const fb = schema.attemptFeedback;
const act = schema.learningActivities;
const asg = schema.activityAssignments;
const en = schema.studentEnrollments;
const idSchema = z.uuid();
const keySchema = z
  .string()
  .trim()
  .min(8, "Reload the page and try again.")
  .max(100, "Reload the page and try again.");

/** Activity types a student can answer on screen; a printed worksheet is typed in by a teacher. */
export const ONLINE_PRACTICE_TYPES = [
  "question_set",
  "guided_practice",
] as const;
export const ENTRY_TYPES = [
  "question_set",
  "guided_practice",
  "offline_worksheet",
] as const;

export type PracticeSubject = {
  tenantId: string;
  studentId: string;
  /** Active enrollments the caller already decided this person may use for this child. */
  enrollmentIds: string[];
  source: Extract<AttemptSource, "student" | "guardian_helped">;
  /** Who is signed in. */
  userId: string;
  requestId?: string | null;
};

type Groups = { sectionIds: string[]; batchIds: string[] };

const questionsOf = (content: unknown): Question[] =>
  ((content as ActivityContent).questions ?? []) as Question[];

async function audit(
  db: DbExecutor,
  tenantId: string,
  userId: string,
  requestId: string | null | undefined,
  action: string,
  resourceType: string,
  id: string,
  values: Record<string, unknown> = {},
) {
  await writeAuditLog(db, {
    tenantId,
    actorUserId: userId,
    source: "app",
    action,
    resourceType,
    resourceId: id,
    newValues: values,
    requestId: requestId ?? null,
  });
}

/** Current sections and open batches of one enrollment. */
async function groupsOf(
  db: DbExecutor,
  tenantId: string,
  enrollmentId: string,
): Promise<Groups> {
  const [sections, batches] = await Promise.all([
    db
      .select({ id: schema.enrollmentPlacements.sectionId })
      .from(schema.enrollmentPlacements)
      .where(
        and(
          eq(schema.enrollmentPlacements.tenantId, tenantId),
          eq(schema.enrollmentPlacements.enrollmentId, enrollmentId),
          sql`${schema.enrollmentPlacements.endedAt} is null`,
        ),
      ),
    db
      .select({ id: schema.enrollmentBatchAssignments.batchId })
      .from(schema.enrollmentBatchAssignments)
      .where(
        and(
          eq(schema.enrollmentBatchAssignments.tenantId, tenantId),
          eq(schema.enrollmentBatchAssignments.enrollmentId, enrollmentId),
          sql`${schema.enrollmentBatchAssignments.endedAt} is null`,
        ),
      ),
  ]);
  return {
    sectionIds: sections.map((s) => s.id).filter((x): x is string => !!x),
    batchIds: batches.map((b) => b.id),
  };
}

const groupMatch = (groups: Groups) =>
  sql`(${
    groups.sectionIds.length
      ? inArray(asg.sectionId, groups.sectionIds)
      : sql`false`
  } or ${
    groups.batchIds.length ? inArray(asg.batchId, groups.batchIds) : sql`false`
  })`;

/**
 * Phase 72 (ADR-0077): where a teacher chose the two or three activities a class picks from for a concept, only those
 * are offered for that concept; elsewhere every published activity is.
 */
async function restrictToChoices<T extends { id: string; conceptId: string }>(
  db: DbExecutor,
  tenantId: string,
  groups: Groups,
  rows: T[],
): Promise<T[]> {
  if (!rows.length) return rows;
  const cs = schema.activityChoiceSets;
  const sets = await db
    .select({ conceptId: cs.conceptId, activityIds: cs.activityIds })
    .from(cs)
    .where(
      and(
        eq(cs.tenantId, tenantId),
        inArray(cs.conceptId, [...new Set(rows.map((r) => r.conceptId))]),
        sql`(${
          groups.sectionIds.length
            ? inArray(cs.sectionId, groups.sectionIds)
            : sql`false`
        } or ${
          groups.batchIds.length
            ? inArray(cs.batchId, groups.batchIds)
            : sql`false`
        })`,
      ),
    );
  if (!sets.length) return rows;
  const allowed = new Map<string, Set<string>>();
  for (const set of sets) {
    const into = allowed.get(set.conceptId) ?? new Set<string>();
    for (const id of set.activityIds) into.add(id);
    allowed.set(set.conceptId, into);
  }
  return rows.filter((r) => allowed.get(r.conceptId)?.has(r.id) ?? true);
}

type SubjectEnrollment = {
  enrollmentId: string;
  branchProgramId: string;
  groups: Groups;
};

async function subjectEnrollments(
  db: DbExecutor,
  subject: PracticeSubject,
): Promise<SubjectEnrollment[]> {
  if (!subject.enrollmentIds.length) return [];
  const rows = await db
    .select({ id: en.id, branchProgramId: en.branchProgramId })
    .from(en)
    .where(
      and(
        eq(en.tenantId, subject.tenantId),
        eq(en.studentId, subject.studentId),
        eq(en.status, "active"),
        inArray(en.id, subject.enrollmentIds),
      ),
    )
    .orderBy(asc(en.createdAt));
  return Promise.all(
    rows.map(async (r) => ({
      enrollmentId: r.id,
      branchProgramId: r.branchProgramId,
      groups: await groupsOf(db, subject.tenantId, r.id),
    })),
  );
}

// ------------------------------------------------------------------ listing

export type PracticeListItem = {
  activityId: string;
  enrollmentId: string;
  title: string;
  type: (typeof ONLINE_PRACTICE_TYPES)[number];
  subjectName: string;
  conceptTitle: string;
  conceptId: string;
  /** Phase 72: how to do it without a screen. */
  offlineAlternative: string;
  questionCount: number;
  openAttemptId: string | null;
  submittedCount: number;
  lastSubmittedAt: Date | null;
};

export type PracticeList = { enabled: boolean; items: PracticeListItem[] };

/** Published activities with questions that this child may practise, with where they left off. */
export async function listPractice(
  db: Database,
  subject: PracticeSubject,
): Promise<PracticeList> {
  if (!(await isFeatureEnabled(db, subject.tenantId, "education.practice")))
    return { enabled: false, items: [] };
  const items: PracticeListItem[] = [];
  for (const e of await subjectEnrollments(db, subject)) {
    if (!e.groups.sectionIds.length && !e.groups.batchIds.length) continue;
    const rows = await db
      .select({
        id: act.id,
        title: act.title,
        type: act.type,
        content: act.content,
        conceptTitle: schema.concepts.title,
        conceptId: act.conceptId,
        offlineAlternative: act.offlineAlternative,
        subjectName: schema.subjects.name,
      })
      .from(act)
      .innerJoin(
        schema.concepts,
        and(
          eq(schema.concepts.tenantId, act.tenantId),
          eq(schema.concepts.id, act.conceptId),
        ),
      )
      .innerJoin(
        schema.subjects,
        and(
          eq(schema.subjects.tenantId, act.tenantId),
          eq(schema.subjects.id, schema.concepts.subjectId),
        ),
      )
      .where(
        and(
          eq(act.tenantId, subject.tenantId),
          eq(act.status, "published"),
          eq(act.branchProgramId, e.branchProgramId),
          inArray(act.type, [...ONLINE_PRACTICE_TYPES]),
          sql`exists (select 1 from ${asg} where ${asg.tenantId} = ${act.tenantId} and ${asg.activityId} = ${act.id} and ${groupMatch(e.groups)})`,
        ),
      )
      .orderBy(desc(act.publishedAt), desc(act.id))
      .limit(100)
      .then((found) =>
        restrictToChoices(db, subject.tenantId, e.groups, found),
      );
    if (!rows.length) continue;
    const mine = await db
      .select({
        activityId: att.activityId,
        id: att.id,
        status: att.status,
        submittedAt: att.submittedAt,
      })
      .from(att)
      .where(
        and(
          eq(att.tenantId, subject.tenantId),
          eq(att.studentId, subject.studentId),
          eq(att.enrollmentId, e.enrollmentId),
          inArray(
            att.activityId,
            rows.map((r) => r.id),
          ),
        ),
      );
    for (const r of rows) {
      const own = mine.filter((m) => m.activityId === r.id);
      const submitted = own.filter((m) => m.status === "submitted");
      items.push({
        activityId: r.id,
        enrollmentId: e.enrollmentId,
        title: r.title,
        type: r.type as PracticeListItem["type"],
        subjectName: r.subjectName,
        conceptTitle: r.conceptTitle,
        conceptId: r.conceptId,
        offlineAlternative: r.offlineAlternative,
        questionCount: questionsOf(r.content).length,
        openAttemptId: own.find((m) => m.status === "in_progress")?.id ?? null,
        submittedCount: submitted.length,
        lastSubmittedAt:
          submitted
            .map((m) => m.submittedAt!)
            .sort((a, b) => b.getTime() - a.getTime())[0] ?? null,
      });
    }
  }
  return { enabled: true, items };
}

// --------------------------------------------------------------------- start

/** Starts practising an activity, or resumes the open attempt; the same key twice gives the same attempt. */
export async function startAttempt(
  db: Database,
  subject: PracticeSubject,
  activityId: string,
  idempotencyKey: string,
): Promise<{ attemptId: string; resumed: boolean }> {
  await assertFeature(db, subject.tenantId, "education.practice");
  const key = keySchema.parse(idempotencyKey);
  if (!idSchema.safeParse(activityId).success)
    throw new PracticeNotFoundError();
  return db.transaction(async (tx) => {
    let enrollment: SubjectEnrollment | null = null;
    let questionCount = 0;
    for (const e of await subjectEnrollments(tx, subject)) {
      const [row] = await tx
        .select({ content: act.content })
        .from(act)
        .where(
          and(
            eq(act.tenantId, subject.tenantId),
            eq(act.id, activityId),
            eq(act.status, "published"),
            eq(act.branchProgramId, e.branchProgramId),
            inArray(act.type, [...ONLINE_PRACTICE_TYPES]),
            sql`exists (select 1 from ${asg} where ${asg.tenantId} = ${act.tenantId} and ${asg.activityId} = ${act.id} and ${groupMatch(e.groups)})`,
          ),
        );
      if (row) {
        enrollment = e;
        questionCount = questionsOf(row.content).length;
        break;
      }
    }
    if (!enrollment || questionCount === 0) throw new PracticeNotFoundError();
    const scope = and(
      eq(att.tenantId, subject.tenantId),
      eq(att.enrollmentId, enrollment.enrollmentId),
      eq(att.activityId, activityId),
    );
    const [sameKey] = await tx
      .select({ id: att.id })
      .from(att)
      .where(and(scope, eq(att.idempotencyKey, key)));
    if (sameKey) return { attemptId: sameKey.id, resumed: true };
    const openAttempt = () =>
      tx
        .select({ id: att.id })
        .from(att)
        .where(
          and(
            scope,
            eq(att.status, "in_progress"),
            sql`${att.source} <> 'teacher_entered'`,
          ),
        );
    const [open] = await openAttempt();
    if (open) return { attemptId: open.id, resumed: true };
    const [created] = await tx
      .insert(att)
      .values({
        tenantId: subject.tenantId,
        studentId: subject.studentId,
        enrollmentId: enrollment.enrollmentId,
        activityId,
        source: subject.source,
        responses: Array<string>(questionCount).fill(""),
        loggedInUserId: subject.userId,
        idempotencyKey: key,
      })
      .onConflictDoNothing()
      .returning({ id: att.id });
    if (!created) {
      // Two taps at once: the other one won; use its attempt.
      const [winner] = await openAttempt();
      if (!winner) throw new PracticeStateError("Please try again.", "busy");
      return { attemptId: winner.id, resumed: true };
    }
    await audit(
      tx,
      subject.tenantId,
      subject.userId,
      subject.requestId,
      "practice.attempt_started",
      "student_attempt",
      created.id,
      { activityId, source: subject.source },
    );
    return { attemptId: created.id, resumed: false };
  });
}

// ---------------------------------------------------------------------- view

export type PracticeQuestionView = {
  index: number;
  type: Question["type"];
  prompt: string;
  picture?: string;
  options: string[];
  optionPictures?: string[];
  response: string;
  /** The hint, only once asked for. */
  hint: string | null;
  canAskHint: boolean;
  outcome: AttemptOutcome | null;
  /** Words shown after the answer: reviewed feedback, a fixed encouragement line, or a teacher's own words. */
  feedback: { text: string; source: string }[];
  /** The expected answer, only once the attempt is handed in. */
  expectedAnswer: string | null;
};

export type PracticeAttemptView = {
  attemptId: string;
  activityId: string;
  title: string;
  language: string;
  status: AttemptStatus;
  source: AttemptSource;
  currentIndex: number;
  questionCount: number;
  questions: PracticeQuestionView[];
  /** Encouragement for the whole attempt, after hand-in. */
  encouragement: string | null;
  teacherComment: string | null;
  /** Counts of this child's own answers; never compared with anyone. */
  counts: {
    understood: number;
    toReview: number;
    notYet: number;
    unanswered: number;
  };
  startedAt: Date;
  submittedAt: Date | null;
};

type LoadedAttempt = {
  id: string;
  tenantId: string;
  studentId: string;
  enrollmentId: string;
  activityId: string;
  source: AttemptSource;
  status: AttemptStatus;
  responses: string[];
  currentIndex: number;
  hintsShown: number[];
  startedAt: Date;
  submittedAt: Date | null;
  title: string;
  language: string;
  questions: Question[];
};

async function loadAttempt(
  db: DbExecutor,
  subject: Pick<PracticeSubject, "tenantId" | "studentId" | "enrollmentIds">,
  attemptId: string,
): Promise<LoadedAttempt | null> {
  if (!idSchema.safeParse(attemptId).success || !subject.enrollmentIds.length)
    return null;
  const [row] = await db
    .select({
      id: att.id,
      tenantId: att.tenantId,
      studentId: att.studentId,
      enrollmentId: att.enrollmentId,
      activityId: att.activityId,
      source: att.source,
      status: att.status,
      responses: att.responses,
      currentIndex: att.currentIndex,
      hintsShown: att.hintsShown,
      startedAt: att.startedAt,
      submittedAt: att.submittedAt,
      title: act.title,
      language: act.language,
      content: act.content,
    })
    .from(att)
    .innerJoin(
      act,
      and(eq(act.tenantId, att.tenantId), eq(act.id, att.activityId)),
    )
    .where(
      and(
        eq(att.tenantId, subject.tenantId),
        eq(att.id, attemptId),
        eq(att.studentId, subject.studentId),
        inArray(att.enrollmentId, subject.enrollmentIds),
      ),
    );
  if (!row) return null;
  const { content, ...rest } = row;
  return { ...rest, questions: questionsOf(content) };
}

async function viewOf(
  db: DbExecutor,
  a: LoadedAttempt,
): Promise<PracticeAttemptView> {
  const rows = await db
    .select({
      questionIndex: fb.questionIndex,
      outcome: fb.outcome,
      text: fb.feedbackText,
      source: fb.feedbackSource,
    })
    .from(fb)
    .where(and(eq(fb.tenantId, a.tenantId), eq(fb.attemptId, a.id)))
    .orderBy(asc(fb.createdAt));
  const done = a.status === "submitted";
  const questions = a.questions.map<PracticeQuestionView>((q, index) => {
    const mine = rows.filter((r) => r.questionIndex === index);
    const shown = a.hintsShown.includes(index);
    return {
      index,
      type: q.type,
      prompt: q.prompt,
      picture: q.picture,
      options: q.options,
      optionPictures: q.optionPictures,
      response: a.responses[index] ?? "",
      hint: shown && q.hint ? q.hint : null,
      canAskHint: !!q.hint && !shown && !done,
      outcome: mine.find((r) => r.outcome)?.outcome ?? null,
      feedback: mine.map((r) => ({ text: r.text, source: r.source })),
      expectedAnswer: done && q.answer ? q.answer : null,
    };
  });
  const count = (o: AttemptOutcome) =>
    questions.filter((q) => q.outcome === o).length;
  return {
    attemptId: a.id,
    activityId: a.activityId,
    title: a.title,
    language: a.language,
    status: a.status,
    source: a.source,
    currentIndex: Math.min(a.currentIndex, Math.max(0, questions.length - 1)),
    questionCount: questions.length,
    questions,
    encouragement:
      rows.find(
        (r) => r.questionIndex === null && r.source === "encouragement_bank",
      )?.text ?? null,
    teacherComment:
      rows.find(
        (r) => r.questionIndex === null && r.source === "teacher_written",
      )?.text ?? null,
    counts: {
      understood: count("understood"),
      toReview: count("teacher_to_review"),
      notYet: count("not_yet"),
      unanswered: questions.filter((q) => !q.response.trim()).length,
    },
    startedAt: a.startedAt,
    submittedAt: a.submittedAt,
  };
}

/** One attempt of this child, or null for anything that is not theirs. */
export async function getAttemptView(
  db: Database,
  subject: PracticeSubject,
  attemptId: string,
): Promise<PracticeAttemptView | null> {
  if (!(await isFeatureEnabled(db, subject.tenantId, "education.practice")))
    return null;
  const a = await loadAttempt(db, subject, attemptId);
  return a ? viewOf(db, a) : null;
}

/** This child's handed-in attempts of one activity, newest first (links to read them again). */
export async function listSubmittedAttempts(
  db: Database,
  subject: PracticeSubject,
  activityId: string,
): Promise<{ attemptId: string; submittedAt: Date; source: AttemptSource }[]> {
  if (
    !idSchema.safeParse(activityId).success ||
    !subject.enrollmentIds.length ||
    !(await isFeatureEnabled(db, subject.tenantId, "education.practice"))
  )
    return [];
  const rows = await db
    .select({ id: att.id, at: att.submittedAt, source: att.source })
    .from(att)
    .where(
      and(
        eq(att.tenantId, subject.tenantId),
        eq(att.studentId, subject.studentId),
        inArray(att.enrollmentId, subject.enrollmentIds),
        eq(att.activityId, activityId),
        eq(att.status, "submitted"),
      ),
    )
    .orderBy(desc(att.submittedAt))
    .limit(20);
  return rows.map((r) => ({
    attemptId: r.id,
    submittedAt: r.at!,
    source: r.source,
  }));
}

// -------------------------------------------------------------------- answer

/** Replaces the feedback of one question with what the new answer earns; nothing for a blank answer. */
async function writeQuestionFeedback(
  db: DbExecutor,
  a: Pick<LoadedAttempt, "id" | "tenantId" | "language">,
  index: number,
  question: Question,
  outcome: CheckOutcome,
) {
  await db
    .delete(fb)
    .where(
      and(
        eq(fb.tenantId, a.tenantId),
        eq(fb.attemptId, a.id),
        eq(fb.questionIndex, index),
        sql`${fb.feedbackSource} <> 'teacher_written'`,
      ),
    );
  if (outcome === "unanswered") return;
  const base = { tenantId: a.tenantId, attemptId: a.id, questionIndex: index };
  if (outcome === "not_yet")
    await db.insert(fb).values({
      ...base,
      outcome,
      feedbackText: question.feedback,
      feedbackSource: "reviewed_activity",
    });
  else
    await db.insert(fb).values({
      ...base,
      outcome,
      feedbackText: encouragement(
        outcome === "understood" ? "understood" : "review",
        a.language,
        `${a.id}:${index}`,
      ),
      feedbackSource: "encouragement_bank",
    });
}

async function lockAttempt(db: DbExecutor, tenantId: string, id: string) {
  await db.execute(
    sql`select 1 from student_attempts where tenant_id = ${tenantId} and id = ${id} for update`,
  );
}

function openAttemptOrThrow(a: LoadedAttempt | null): LoadedAttempt {
  if (!a) throw new PracticeNotFoundError();
  if (a.status !== "in_progress")
    throw new PracticeStateError(
      "This practice is already handed in.",
      "handed",
    );
  return a;
}

function questionAt(a: LoadedAttempt, index: number): Question {
  const q = Number.isInteger(index) ? a.questions[index] : undefined;
  if (!q) throw new PracticeNotFoundError();
  return q;
}

/** Saves one answer and checks it. Safe to repeat: the same answer gives the same state and the same words. */
export async function saveAnswer(
  db: Database,
  subject: PracticeSubject,
  attemptId: string,
  index: number,
  response: string,
): Promise<PracticeAttemptView> {
  await assertFeature(db, subject.tenantId, "education.practice");
  return db.transaction(async (tx) => {
    await lockAttempt(tx, subject.tenantId, attemptId);
    const a = openAttemptOrThrow(await loadAttempt(tx, subject, attemptId));
    const q = questionAt(a, index);
    const text = validateResponse(q, response);
    const responses = [...a.responses];
    responses[index] = text;
    await tx
      .update(att)
      .set({ responses, currentIndex: index })
      .where(and(eq(att.tenantId, a.tenantId), eq(att.id, a.id)));
    await writeQuestionFeedback(tx, a, index, q, checkAnswer(q, text));
    return viewOf(tx, { ...a, responses, currentIndex: index });
  });
}

/** Goes to another question (after the feedback, or back to an earlier one). */
export async function moveToQuestion(
  db: Database,
  subject: PracticeSubject,
  attemptId: string,
  index: number,
): Promise<void> {
  await assertFeature(db, subject.tenantId, "education.practice");
  await db.transaction(async (tx) => {
    await lockAttempt(tx, subject.tenantId, attemptId);
    const a = openAttemptOrThrow(await loadAttempt(tx, subject, attemptId));
    questionAt(a, index);
    await tx
      .update(att)
      .set({ currentIndex: index })
      .where(and(eq(att.tenantId, a.tenantId), eq(att.id, a.id)));
  });
}

/** Shows the hint of one question; asking again changes nothing. */
export async function showHint(
  db: Database,
  subject: PracticeSubject,
  attemptId: string,
  index: number,
): Promise<void> {
  await assertFeature(db, subject.tenantId, "education.practice");
  await db.transaction(async (tx) => {
    await lockAttempt(tx, subject.tenantId, attemptId);
    const a = openAttemptOrThrow(await loadAttempt(tx, subject, attemptId));
    const q = questionAt(a, index);
    if (!q.hint || a.hintsShown.includes(index)) return;
    await tx
      .update(att)
      .set({ hintsShown: [...a.hintsShown, index].sort((x, y) => x - y) })
      .where(and(eq(att.tenantId, a.tenantId), eq(att.id, a.id)));
  });
}

// -------------------------------------------------------------------- submit

/** Counts of understood questions in this child's earlier handed-in attempts of the same activity (newest first). */
async function earlierUnderstood(
  db: DbExecutor,
  a: Pick<LoadedAttempt, "id" | "tenantId" | "studentId" | "activityId">,
): Promise<number | null> {
  const result = await db.execute<{ understood: string }>(sql`
    select count(f.id) filter (where f.outcome = 'understood')::text as understood
    from student_attempts t
    left join attempt_feedback f on f.tenant_id = t.tenant_id and f.attempt_id = t.id
    where t.tenant_id = ${a.tenantId} and t.student_id = ${a.studentId} and t.activity_id = ${a.activityId}
      and t.status = 'submitted' and t.id <> ${a.id}
    group by t.id, t.submitted_at
    order by t.submitted_at desc
    limit 1`);
  const row = result.rows[0];
  return row ? Number(row.understood) : null;
}

/** Hands in the attempt (while the transaction holds it open) and records the encouragement for the whole try. */
async function finishAttempt(db: DbExecutor, a: LoadedAttempt) {
  if (a.responses.every((r) => !r.trim()))
    throw new PracticeStateError(
      "Answer at least one question first.",
      "blank",
    );
  const rows = await db
    .select({ outcome: fb.outcome })
    .from(fb)
    .where(and(eq(fb.tenantId, a.tenantId), eq(fb.attemptId, a.id)));
  const understood = rows.filter((r) => r.outcome === "understood").length;
  const before = await earlierUnderstood(db, a);
  const kind =
    before === null ? "finished" : understood > before ? "improved" : "again";
  await db
    .update(att)
    .set({ status: "submitted", submittedAt: new Date() })
    .where(and(eq(att.tenantId, a.tenantId), eq(att.id, a.id)));
  await db.insert(fb).values({
    tenantId: a.tenantId,
    attemptId: a.id,
    questionIndex: null,
    feedbackText: encouragement(kind, a.language, a.id),
    feedbackSource: "encouragement_bank",
  });
  // Phase 63: the hand-in is also evidence of what the child did on the activity's concept.
  await recordPracticeEvidence(db, a.tenantId, a.id);
  return { understood, kind };
}

/** Hands in the practice. Handing in twice is the same as once. */
export async function submitAttempt(
  db: Database,
  subject: PracticeSubject,
  attemptId: string,
): Promise<PracticeAttemptView> {
  await assertFeature(db, subject.tenantId, "education.practice");
  return db.transaction(async (tx) => {
    await lockAttempt(tx, subject.tenantId, attemptId);
    const a = await loadAttempt(tx, subject, attemptId);
    if (!a) throw new PracticeNotFoundError();
    if (a.status === "in_progress") {
      const { understood, kind } = await finishAttempt(tx, a);
      await audit(
        tx,
        subject.tenantId,
        subject.userId,
        subject.requestId,
        "practice.attempt_submitted",
        "student_attempt",
        a.id,
        { activityId: a.activityId, understood, encouragement: kind },
      );
    }
    return viewOf(tx, (await loadAttempt(tx, subject, attemptId))!);
  });
}

// ====================================================================
// Teachers: typing in a printed worksheet, reading who practised, comments
// ====================================================================

type Group = NonNullable<ReturnType<typeof parseTimetableGroupKey>>;

type EntryTarget = {
  activity: {
    id: string;
    title: string;
    type: string;
    language: string;
    branchProgramId: string;
    questions: Question[];
    subjectId: string;
    subjectName: string;
  };
  group: Group;
  groupKey: string;
  groupLabel: string;
  branchId: string;
};

/** Published activity, group and teacher's scope for entering answers. Null for anything else (never says why). */
async function loadEntryTarget(
  db: DbExecutor,
  context: AccessContext,
  activityId: string,
  groupKey: string,
): Promise<EntryTarget | null> {
  const group = parseTimetableGroupKey(groupKey);
  if (!group || !idSchema.safeParse(activityId).success) return null;
  const [row] = await db
    .select({
      id: act.id,
      title: act.title,
      type: act.type,
      language: act.language,
      branchProgramId: act.branchProgramId,
      content: act.content,
      subjectId: schema.concepts.subjectId,
      subjectName: schema.subjects.name,
    })
    .from(act)
    .innerJoin(
      schema.concepts,
      and(
        eq(schema.concepts.tenantId, act.tenantId),
        eq(schema.concepts.id, act.conceptId),
      ),
    )
    .innerJoin(
      schema.subjects,
      and(
        eq(schema.subjects.tenantId, act.tenantId),
        eq(schema.subjects.id, schema.concepts.subjectId),
      ),
    )
    .where(
      and(
        eq(act.tenantId, context.tenantId),
        eq(act.id, activityId),
        eq(act.status, "published"),
        inArray(act.type, [...ENTRY_TYPES]),
      ),
    );
  if (!row) return null;
  const info = await loadAttendanceGroup(db, context.tenantId, group);
  if (!info || info.branchProgramId !== row.branchProgramId) return null;
  if (!canAccessBranch(context, info.branchId)) return null;
  const teaches =
    can(context, "syllabus.manage") ||
    (await canTeachGroup(db as Database, context, {
      ...group,
      subjectId: row.subjectId,
    }));
  if (!teaches) return null;
  const [assigned] = await db
    .select({ id: asg.id })
    .from(asg)
    .where(
      and(
        eq(asg.tenantId, context.tenantId),
        eq(asg.activityId, row.id),
        "sectionId" in group
          ? eq(asg.sectionId, group.sectionId)
          : eq(asg.batchId, group.batchId),
      ),
    );
  if (!assigned) return null;
  const { content, ...activity } = row;
  return {
    activity: { ...activity, questions: questionsOf(content) },
    group,
    groupKey: timetableGroupKey(group),
    groupLabel: info.label,
    branchId: info.branchId,
  };
}

export type RosterStudent = {
  enrollmentId: string;
  studentId: string;
  fullName: string;
};

async function groupRoster(
  db: DbExecutor,
  tenantId: string,
  group: Group,
  branchProgramId: string,
): Promise<RosterStudent[]> {
  const joined =
    "sectionId" in group
      ? sql`from enrollment_placements p
            join student_enrollments e on e.tenant_id = p.tenant_id and e.id = p.enrollment_id
            join students s on s.tenant_id = e.tenant_id and s.id = e.student_id
            where p.tenant_id = ${tenantId} and p.section_id = ${group.sectionId} and p.ended_at is null`
      : sql`from enrollment_batch_assignments p
            join student_enrollments e on e.tenant_id = p.tenant_id and e.id = p.enrollment_id
            join students s on s.tenant_id = e.tenant_id and s.id = e.student_id
            where p.tenant_id = ${tenantId} and p.batch_id = ${group.batchId} and p.ended_at is null`;
  const result = await db.execute<{
    enrollment_id: string;
    student_id: string;
    full_name: string;
  }>(sql`select e.id as enrollment_id, s.id as student_id, s.full_name ${joined}
         and e.status = 'active' and e.branch_program_id = ${branchProgramId}
         order by s.full_name, s.id`);
  return result.rows.map((r) => ({
    enrollmentId: r.enrollment_id,
    studentId: r.student_id,
    fullName: r.full_name,
  }));
}

export type EntryChoice = {
  activityId: string;
  title: string;
  type: string;
  subjectName: string;
  groups: { key: string; label: string }[];
};

/** Published activities with questions that this person may enter answers for, with the classes or batches. */
export async function listEntryChoices(
  db: Database,
  context: AccessContext,
): Promise<EntryChoice[]> {
  assertCan(context, "practice.enter");
  if (!(await isFeatureEnabled(db, context.tenantId, "education.practice")))
    return [];
  const rows = await db
    .select({
      activityId: act.id,
      sectionId: asg.sectionId,
      batchId: asg.batchId,
    })
    .from(act)
    .innerJoin(
      asg,
      and(eq(asg.tenantId, act.tenantId), eq(asg.activityId, act.id)),
    )
    .where(
      and(
        eq(act.tenantId, context.tenantId),
        eq(act.status, "published"),
        inArray(act.type, [...ENTRY_TYPES]),
      ),
    )
    .orderBy(desc(act.publishedAt), desc(act.id))
    .limit(300);
  const byActivity = new Map<string, EntryChoice>();
  for (const r of rows) {
    const key = timetableGroupKey(
      r.sectionId ? { sectionId: r.sectionId } : { batchId: r.batchId! },
    );
    const target = await loadEntryTarget(db, context, r.activityId, key);
    if (!target) continue;
    const entry = byActivity.get(r.activityId) ?? {
      activityId: r.activityId,
      title: target.activity.title,
      type: target.activity.type,
      subjectName: target.activity.subjectName,
      groups: [],
    };
    entry.groups.push({ key: target.groupKey, label: target.groupLabel });
    byActivity.set(r.activityId, entry);
  }
  return [...byActivity.values()];
}

export type EntrySheet = {
  activityId: string;
  title: string;
  type: string;
  groupKey: string;
  groupLabel: string;
  questions: {
    index: number;
    type: Question["type"];
    prompt: string;
    options: string[];
  }[];
  students: (RosterStudent & {
    handedIn: number;
    lastAt: Date | null;
    lastCounts: { understood: number; toReview: number; notYet: number } | null;
    lastAttemptId: string | null;
    lastSource: AttemptSource | null;
    teacherComment: string | null;
    /** Phase 72: the student's own voluntary reflection on that try, if they wrote one. Never graded. */
    reflection: Partial<Record<ReflectionPrompt, string>> | null;
  })[];
};

/** The class list for one activity with what each child has handed in. Alphabetical: never ordered by results. */
export async function getEntrySheet(
  db: Database,
  context: AccessContext,
  activityId: string,
  groupKey: string,
): Promise<EntrySheet | null> {
  assertCan(context, "practice.enter");
  await assertFeature(db, context.tenantId, "education.practice");
  const target = await loadEntryTarget(db, context, activityId, groupKey);
  if (!target) return null;
  const roster = await groupRoster(
    db,
    context.tenantId,
    target.group,
    target.activity.branchProgramId,
  );
  const enrollmentIds = roster.map((r) => r.enrollmentId);
  const latest = enrollmentIds.length
    ? await db.execute<{
        enrollment_id: string;
        attempt_id: string;
        submitted_at: Date;
        source: AttemptSource;
        handed_in: string;
      }>(sql`
        select distinct on (t.enrollment_id) t.enrollment_id, t.id as attempt_id, t.submitted_at, t.source,
          (select count(*) from student_attempts c where c.tenant_id = t.tenant_id and c.enrollment_id = t.enrollment_id
             and c.activity_id = t.activity_id and c.status = 'submitted')::text as handed_in
        from student_attempts t
        where t.tenant_id = ${context.tenantId} and t.activity_id = ${activityId} and t.status = 'submitted'
          and t.enrollment_id in (${sql.join(
            enrollmentIds.map((e) => sql`${e}::uuid`),
            sql`, `,
          )})
        order by t.enrollment_id, t.submitted_at desc`)
    : { rows: [] };
  const latestIds = latest.rows.map((r) => r.attempt_id);
  const feedback = latestIds.length
    ? await db
        .select({
          attemptId: fb.attemptId,
          outcome: fb.outcome,
          source: fb.feedbackSource,
          text: fb.feedbackText,
          questionIndex: fb.questionIndex,
        })
        .from(fb)
        .where(
          and(
            eq(fb.tenantId, context.tenantId),
            inArray(fb.attemptId, latestIds),
          ),
        )
    : [];
  const attemptIds = latest.rows.map((r) => r.attempt_id);
  const reflections = attemptIds.length
    ? await db
        .select({
          attemptId: schema.studentReflections.attemptId,
          answers: schema.studentReflections.answers,
        })
        .from(schema.studentReflections)
        .where(
          and(
            eq(schema.studentReflections.tenantId, context.tenantId),
            inArray(schema.studentReflections.attemptId, attemptIds),
          ),
        )
    : [];
  return {
    activityId,
    title: target.activity.title,
    type: target.activity.type,
    groupKey: target.groupKey,
    groupLabel: target.groupLabel,
    questions: target.activity.questions.map((q, index) => ({
      index,
      type: q.type,
      prompt: q.prompt,
      options: q.options,
    })),
    students: roster.map((s) => {
      const row = latest.rows.find((r) => r.enrollment_id === s.enrollmentId);
      const mine = row
        ? feedback.filter((f) => f.attemptId === row.attempt_id)
        : [];
      const count = (o: AttemptOutcome) =>
        mine.filter((f) => f.outcome === o).length;
      return {
        ...s,
        handedIn: row ? Number(row.handed_in) : 0,
        lastAt: row?.submitted_at ?? null,
        lastAttemptId: row?.attempt_id ?? null,
        lastSource: row?.source ?? null,
        lastCounts: row
          ? {
              understood: count("understood"),
              toReview: count("teacher_to_review"),
              notYet: count("not_yet"),
            }
          : null,
        teacherComment:
          mine.find(
            (f) => f.questionIndex === null && f.source === "teacher_written",
          )?.text ?? null,
        reflection:
          reflections.find((r) => r.attemptId === row?.attempt_id)?.answers ??
          null,
      };
    }),
  };
}

const batchKeySchema = z
  .string()
  .trim()
  .min(8, "Reload the page and try again.")
  .max(50, "Reload the page and try again.");

export type BulkEntryResult = {
  created: number;
  alreadyEntered: number;
  skippedBlank: number;
};

/**
 * A teacher types in the answers from printed worksheets (`teacher_entered`). Each child's row becomes one attempt that
 * is answered, checked and handed in inside this transaction, so the evidence is the same as when the child practises
 * on screen. A blank row is skipped; sending the same sheet twice (same `batchKey`) adds nothing.
 */
export async function enterAttemptsInBulk(
  db: Database,
  context: AccessContext,
  input: {
    activityId: string;
    groupKey: string;
    batchKey: string;
    rows: { enrollmentId: string; responses: string[] }[];
  },
): Promise<BulkEntryResult> {
  assertCan(context, "practice.enter");
  await assertFeature(db, context.tenantId, "education.practice");
  const batchKey = batchKeySchema.parse(input.batchKey);
  return db.transaction(async (tx) => {
    const target = await loadEntryTarget(
      tx,
      context,
      input.activityId,
      input.groupKey,
    );
    if (!target) throw new PracticeNotFoundError();
    const roster = new Map(
      (
        await groupRoster(
          tx,
          context.tenantId,
          target.group,
          target.activity.branchProgramId,
        )
      ).map((r) => [r.enrollmentId, r]),
    );
    const questions = target.activity.questions;
    const result: BulkEntryResult = {
      created: 0,
      alreadyEntered: 0,
      skippedBlank: 0,
    };
    for (const row of input.rows) {
      const child = roster.get(row.enrollmentId);
      if (!child) throw new PracticeNotFoundError();
      if (row.responses.length !== questions.length)
        throw new ResponseInputError("Every question needs an answer box.");
      const responses = row.responses.map((r, i) =>
        validateResponse(questions[i]!, r),
      );
      if (responses.every((r) => !r)) {
        result.skippedBlank += 1;
        continue;
      }
      const key = `bulk:${batchKey}:${row.enrollmentId}`;
      const [existing] = await tx
        .select({ id: att.id })
        .from(att)
        .where(
          and(
            eq(att.tenantId, context.tenantId),
            eq(att.enrollmentId, row.enrollmentId),
            eq(att.activityId, input.activityId),
            eq(att.idempotencyKey, key),
          ),
        );
      if (existing) {
        result.alreadyEntered += 1;
        continue;
      }
      const [created] = await tx
        .insert(att)
        .values({
          tenantId: context.tenantId,
          studentId: child.studentId,
          enrollmentId: child.enrollmentId,
          activityId: input.activityId,
          source: "teacher_entered",
          responses,
          loggedInUserId: context.userId,
          idempotencyKey: key,
        })
        .returning({ id: att.id });
      const attempt: LoadedAttempt = {
        id: created!.id,
        tenantId: context.tenantId,
        studentId: child.studentId,
        enrollmentId: child.enrollmentId,
        activityId: input.activityId,
        source: "teacher_entered",
        status: "in_progress",
        responses,
        currentIndex: 0,
        hintsShown: [],
        startedAt: new Date(),
        submittedAt: null,
        title: target.activity.title,
        language: target.activity.language,
        questions,
      };
      for (const [i, q] of questions.entries())
        await writeQuestionFeedback(
          tx,
          attempt,
          i,
          q,
          checkAnswer(q, responses[i]!),
        );
      await finishAttempt(tx, attempt);
      result.created += 1;
    }
    await audit(
      tx,
      context.tenantId,
      context.userId,
      context.requestId,
      "practice.answers_entered",
      "learning_activity",
      input.activityId,
      { group: target.groupKey, ...result },
    );
    return result;
  });
}

/**
 * A teacher's own words on one handed-in attempt, kept apart from the fixed bank. It must name something the child did
 * and a next step, like reviewed feedback. One comment per attempt; saving again replaces it.
 */
export async function writeTeacherComment(
  db: Database,
  context: AccessContext,
  attemptId: string,
  text: string,
): Promise<void> {
  assertCan(context, "practice.enter");
  await assertFeature(db, context.tenantId, "education.practice");
  const comment = text.trim().replace(/\s+/g, " ");
  if (comment.length > 600)
    throw new ResponseInputError("Keep the comment to 600 characters.");
  if (/[<>]/.test(comment))
    throw new ResponseInputError("Leave out the characters < and >.");
  if (!isConstructiveFeedback(comment))
    throw new ResponseInputError(
      "Say what the child did well or can try next, in a few words. “Wrong” alone is not feedback.",
    );
  await db.transaction(async (tx) => {
    if (!idSchema.safeParse(attemptId).success)
      throw new PracticeNotFoundError();
    const [row] = await tx
      .select({
        id: att.id,
        activityId: att.activityId,
        enrollmentId: att.enrollmentId,
        status: att.status,
      })
      .from(att)
      .where(and(eq(att.tenantId, context.tenantId), eq(att.id, attemptId)));
    if (!row || row.status !== "submitted") throw new PracticeNotFoundError();
    const groups = await groupsOf(tx, context.tenantId, row.enrollmentId);
    let allowed = false;
    for (const key of [
      ...groups.sectionIds.map((id) => timetableGroupKey({ sectionId: id })),
      ...groups.batchIds.map((id) => timetableGroupKey({ batchId: id })),
    ])
      if (await loadEntryTarget(tx, context, row.activityId, key)) {
        allowed = true;
        break;
      }
    if (!allowed) throw new PracticeNotFoundError();
    await tx
      .insert(fb)
      .values({
        tenantId: context.tenantId,
        attemptId: row.id,
        questionIndex: null,
        feedbackText: comment,
        feedbackSource: "teacher_written",
        writtenByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: [
          fb.tenantId,
          fb.attemptId,
          fb.questionIndex,
          fb.feedbackSource,
        ],
        set: { feedbackText: comment, writtenByUserId: context.userId },
      });
    await audit(
      tx,
      context.tenantId,
      context.userId,
      context.requestId,
      "practice.teacher_comment",
      "student_attempt",
      row.id,
      {},
    );
  });
}

// ====================================================================
// Retention
// ====================================================================

export type PracticeSettings = { retentionMonths: number | null };

export async function getPracticeSettings(
  db: Database,
  context: AccessContext,
): Promise<PracticeSettings> {
  assertCanAcrossAllBranches(context, "practice.configure");
  const [row] = await db
    .select({ months: schema.practiceSettings.retentionMonths })
    .from(schema.practiceSettings)
    .where(eq(schema.practiceSettings.tenantId, context.tenantId));
  return { retentionMonths: row?.months ?? null };
}

/** How long attempts are kept after they were handed in (1 to 120 months), or null to keep them until the student's record is erased. */
export async function setRetentionMonths(
  db: Database,
  context: AccessContext,
  months: number | null,
): Promise<void> {
  assertCanAcrossAllBranches(context, "practice.configure");
  await assertFeature(db, context.tenantId, "education.practice");
  const value = z
    .number()
    .int("Use whole months.")
    .min(1, "Keep attempts for at least 1 month.")
    .max(120, "Keep attempts for at most 120 months (10 years).")
    .nullable()
    .parse(months);
  await db.transaction(async (tx) => {
    await tx
      .insert(schema.practiceSettings)
      .values({
        tenantId: context.tenantId,
        retentionMonths: value,
        updatedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: schema.practiceSettings.tenantId,
        set: { retentionMonths: value, updatedByUserId: context.userId },
      });
    await audit(
      tx,
      context.tenantId,
      context.userId,
      context.requestId,
      "practice.retention_set",
      "practice_settings",
      context.tenantId,
      { retentionMonths: value },
    );
  });
}

/**
 * Erases attempts (and their feedback) older than each institute's retention rule. Institutes with no rule keep
 * everything. Run by the cron job; the database refuses any other delete. Returns how many attempts were erased.
 */
export async function purgeExpiredAttempts(
  db: Database,
  now: Date = new Date(),
): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.practice_purge', 'on', true)`);
    const doomed = await tx.execute<{ tenant_id: string; id: string }>(sql`
      select a.tenant_id, a.id
      from student_attempts a
      join practice_settings s on s.tenant_id = a.tenant_id
      where s.retention_months is not null
        and coalesce(a.submitted_at, a.updated_at) < ${now.toISOString()}::timestamptz - make_interval(months => s.retention_months)
      for update of a`);
    if (!doomed.rows.length) return 0;
    const ids = sql.join(
      doomed.rows.map((r) => sql`${r.id}::uuid`),
      sql`, `,
    );
    // Phase 63: evidence and AI rating suggestions made from these attempts go with them.
    await tx.execute(
      sql`delete from assessment_evidence where attempt_id in (${ids})`,
    );
    await tx.execute(
      sql`delete from rating_suggestions where attempt_id in (${ids})`,
    );
    await tx.execute(
      sql`delete from attempt_feedback where attempt_id in (${ids})`,
    );
    await tx.execute(sql`delete from student_attempts where id in (${ids})`);
    const perTenant = new Map<string, number>();
    for (const r of doomed.rows)
      perTenant.set(r.tenant_id, (perTenant.get(r.tenant_id) ?? 0) + 1);
    for (const [tenantId, erased] of perTenant)
      await writeAuditLog(tx, {
        tenantId,
        actorUserId: null,
        source: "script",
        action: "practice.retention_purge",
        resourceType: "practice_settings",
        resourceId: tenantId,
        newValues: { erased },
      });
    return doomed.rows.length;
  });
}
