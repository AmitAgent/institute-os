import { sql } from "drizzle-orm";
import { schema } from "@/lib/db";
import type { EvidenceResult } from "@/lib/db/schema/insights";
import type { DbExecutor } from "@/modules/audit";

/**
 * Practice evidence (Phase 63, ADR-0068), apart from the rest of the insights code so that the practice hand-in (and
 * the portals that use it) never load the AI provider.
 */
/** Evidence from one handed-in practice attempt: from its checked closed answers only. Null when nothing was decided. */
export function practiceResult(counts: {
  understood: number;
  notYet: number;
}): EvidenceResult | null {
  if (counts.understood + counts.notYet === 0) return null;
  if (counts.notYet === 0) return "understood";
  if (counts.understood === 0) return "not_yet";
  return "partly";
}

/**
 * One evidence row for a handed-in practice attempt, from its checked closed answers (open answers wait for the
 * teacher). Called inside the hand-in transaction; does nothing when nothing was decided. Not behind the switch: it is
 * the record of what was done, and the insight pages are what the switch hides.
 */
export async function recordPracticeEvidence(
  db: DbExecutor,
  tenantId: string,
  attemptId: string,
): Promise<void> {
  const rows = await db.execute<{
    student_id: string;
    enrollment_id: string;
    concept_id: string;
    same_program: boolean;
    understood: number;
    not_yet: number;
    to_review: number;
  }>(sql`
    select a.student_id, a.enrollment_id, act.concept_id, (k.branch_program_id = e.branch_program_id) as same_program,
      count(f.id) filter (where f.outcome = 'understood')::int as understood,
      count(f.id) filter (where f.outcome = 'not_yet')::int as not_yet,
      count(f.id) filter (where f.outcome = 'teacher_to_review')::int as to_review
    from student_attempts a
    join learning_activities act on act.tenant_id = a.tenant_id and act.id = a.activity_id
    join concepts k on k.tenant_id = act.tenant_id and k.id = act.concept_id
    join student_enrollments e on e.tenant_id = a.tenant_id and e.id = a.enrollment_id
    left join attempt_feedback f on f.tenant_id = a.tenant_id and f.attempt_id = a.id and f.question_index is not null
    where a.tenant_id = ${tenantId} and a.id = ${attemptId} and a.status = 'submitted'
    group by a.student_id, a.enrollment_id, act.concept_id, k.branch_program_id, e.branch_program_id`);
  const row = rows.rows[0];
  if (!row || !row.same_program) return;
  const result = practiceResult({
    understood: row.understood,
    notYet: row.not_yet,
  });
  if (!result) return;
  await db
    .insert(schema.assessmentEvidence)
    .values({
      tenantId,
      studentId: row.student_id,
      enrollmentId: row.enrollment_id,
      conceptId: row.concept_id,
      evidenceType: "practice",
      result,
      attemptId,
      detail: {
        understood: row.understood,
        notYet: row.not_yet,
        toReview: row.to_review,
      },
    })
    .onConflictDoNothing();
}
