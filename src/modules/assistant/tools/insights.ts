import { AccessDeniedError, can } from "@/modules/identity-access/policy";
import {
  getStudentConcepts,
  studentEnrollmentIds,
  summariseGroupConcepts,
} from "@/modules/education/insights";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { timetableGroupKey } from "@/modules/timetable/timetable";
import {
  part,
  Refusal,
  table,
  type AssistantPart,
  type ToolEnv,
} from "../answer";
import type { CallOf } from "../choice";
import { resolveGroup, resolveStudent } from "../resolve";
import { fill } from "../text";
import { screenLink } from "./common";

/**
 * Phase 63 (ADR-0068): understanding evidence through the assistant, with the asker's own access (`insights.read`,
 * own classes or branches). Counts and states per concept only: never a ranking, never a label of a child, and the
 * group answer never names who may need help.
 */
async function ready(env: ToolEnv) {
  if (!can(env.context, "insights.read")) throw new AccessDeniedError();
  if (
    !(await isFeatureEnabled(
      env.db,
      env.context.tenantId,
      "education.insights",
    ))
  )
    throw new Refusal(env.t.insightsOff);
}

export async function conceptInsights(
  env: ToolEnv,
  call: CallOf<"conceptInsights">,
): Promise<AssistantPart> {
  const { t } = env;
  await ready(env);
  const group = await resolveGroup(env, call.args.group);
  const key = timetableGroupKey(
    "batchId" in group
      ? { batchId: group.batchId }
      : { sectionId: group.sectionId },
  );
  const rows = await summariseGroupConcepts(env.db, env.context, key);
  return part(call.tool, {
    title: fill(t.insightsTitle, { group: group.label }),
    lines: rows.length ? [] : [t.insightsNone],
    table: rows.length
      ? table(
          [
            t.col.concept,
            t.col.subject,
            t.col.evidence,
            t.col.insight,
            t.col.checksDue,
          ],
          rows.map((r) => [
            r.conceptTitle,
            r.subjectName,
            String(r.evidence),
            !r.enoughEvidence
              ? t.insightsNotEnough
              : r.mayNeedHelp
                ? fill(t.insightsHelp, { count: r.mayNeedHelp })
                : t.insightsNoHelp,
            String(r.checksDue),
          ]),
        )
      : null,
    source: screenLink(env, "insights"),
  });
}

export async function studentConcepts(
  env: ToolEnv,
  call: CallOf<"studentConcepts">,
): Promise<AssistantPart> {
  const { t } = env;
  await ready(env);
  const student = await resolveStudent(env, call.args.student);
  const rows: string[][] = [];
  for (const enrollmentId of await studentEnrollmentIds(
    env.db,
    env.context,
    student.id,
  )) {
    const view = await getStudentConcepts(env.db, env.context, enrollmentId);
    for (const c of view?.concepts ?? [])
      rows.push([
        c.conceptTitle,
        c.subjectName,
        t.insightStates[c.judgement.state],
        String(c.counts.understood),
        String(c.counts.partly),
        String(c.counts.not_yet),
      ]);
  }
  return part(call.tool, {
    title: fill(t.studentConceptsTitle, { name: student.label }),
    lines: rows.length ? [] : [t.studentConceptsNone],
    table: rows.length
      ? table(
          [
            t.col.concept,
            t.col.subject,
            t.col.insight,
            t.col.understood,
            t.col.partly,
            t.col.notYet,
          ],
          rows,
        )
      : null,
    source: screenLink(env, "insights"),
  });
}
