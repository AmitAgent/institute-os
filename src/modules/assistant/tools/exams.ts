import { sql } from "drizzle-orm";
import {
  getExamAnalysis,
  getStudentTrend,
  listAnalysedStudents,
} from "@/modules/examinations/analysis";
import { listReviewQueue } from "@/modules/examinations/workflow";
import { AccessDeniedError, can } from "@/modules/identity-access/policy";
import { missingMarks, resultsNow } from "@/modules/reporting";
import { listEnrollmentsForStudent } from "@/modules/students/enrollments";
import { part, table, type AssistantPart, type ToolEnv } from "../answer";
import type { CallOf } from "../choice";
import {
  branchIn,
  resolveExam,
  resolveGroup,
  resolveStudent,
} from "../resolve";
import { fill } from "../text";
import { dateOf, links, pct, screenLink } from "./common";

/** Exam and result tools (Phase 52): published results only, through the analysis service (`exams.read`). */
export async function examResults(
  env: ToolEnv,
  call: CallOf<"examResults">,
): Promise<AssistantPart> {
  const { t } = env;
  const exam = await resolveExam(env, call.args.exam, { publishedOnly: true });
  const analysis = exam
    ? await getExamAnalysis(env.db, env.context, exam.id)
    : null;
  if (!analysis || analysis.groups.length === 0)
    return part(call.tool, { lines: [t.examNone] });
  return part(call.tool, {
    title: fill(t.examTitle, { exam: analysis.name }),
    table: table(
      [t.col.group, t.col.students, t.col.average, t.col.passed],
      analysis.groups.map((g) => [
        g.groupLabel,
        String(g.studentCount),
        pct(g.summary.averagePercent),
        pct(g.summary.passPercent),
      ]),
    ),
    source: screenLink(
      env,
      "exam-analysis",
      {},
      { exam: analysis.examinationId },
    ),
    facts: { groups: analysis.groups.length },
  });
}

async function trendsOf(env: ToolEnv, studentId: string) {
  const enrollments = await listEnrollmentsForStudent(
    env.db,
    env.context,
    studentId,
  );
  const out = [];
  for (const e of enrollments) {
    const trend = await getStudentTrend(env.db, env.context, e.id).catch(
      () => null,
    );
    if (trend) out.push({ enrollmentId: e.id, points: trend.points });
  }
  return out;
}

export async function studentResult(
  env: ToolEnv,
  call: CallOf<"studentResult">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "exams.read")) throw new AccessDeniedError();
  const student = await resolveStudent(env, call.args.student);
  const exam = call.args.exam
    ? await resolveExam(env, call.args.exam, { publishedOnly: true })
    : null;
  const trends = await trendsOf(env, student.id);
  const all = trends.flatMap((x) =>
    x.points.map((p) => ({ ...p, enrollmentId: x.enrollmentId })),
  );
  const point = exam
    ? all.find((p) => p.examinationId === exam.id)
    : all
        .sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime())
        .at(-1);
  // Nothing published yet is an answer, not a refusal.
  if (!point)
    return part(call.tool, {
      title: fill(t.trendStudentTitle, { name: student.label }),
      lines: [fill(t.studentResultNone, { name: student.label })],
      source: screenLink(env, "student", { studentId: student.id }),
    });
  env.slots.exam = { id: point.examinationId, label: point.examName };
  return part(call.tool, {
    title: fill(t.studentResultTitle, {
      name: student.label,
      exam: point.examName,
    }),
    lines: [
      fill(t.studentResultLine, {
        percent: pct(point.percent),
        grade: point.grade ?? "—",
        average: pct(point.groupAveragePercent),
      }),
    ],
    source: screenLink(env, "student-trend", {
      enrollmentId: point.enrollmentId,
    }),
    facts: point.percent ? { percent: Number(point.percent) } : {},
  });
}

export async function studentTrend(
  env: ToolEnv,
  call: CallOf<"studentTrend">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "exams.read")) throw new AccessDeniedError();
  const student = await resolveStudent(env, call.args.student);
  const trends = await trendsOf(env, student.id);
  const points = trends.flatMap((x) => x.points);
  return part(call.tool, {
    title: fill(t.trendStudentTitle, { name: student.label }),
    lines: points.length
      ? []
      : [fill(t.studentResultNone, { name: student.label })],
    table: table(
      [t.col.exam, t.col.date, t.col.percent, t.col.grade, t.col.average],
      points.map((p) => [
        p.examName,
        p.heldOn ?? dateOf(p.publishedAt),
        pct(p.percent),
        p.grade ?? "—",
        pct(p.groupAveragePercent),
      ]),
      points.length,
    ),
    source: trends[0]
      ? screenLink(env, "student-trend", {
          enrollmentId: trends[0].enrollmentId,
        })
      : null,
    facts: { exams: points.length },
  });
}

export async function toppers(
  env: ToolEnv,
  call: CallOf<"toppers">,
): Promise<AssistantPart> {
  const { t } = env;
  const exam = await resolveExam(env, call.args.exam, { publishedOnly: true });
  const analysis = exam
    ? await getExamAnalysis(env.db, env.context, exam.id)
    : null;
  if (!analysis || !analysis.groups.length)
    return part(call.tool, { lines: [t.examNone] });
  let groups = analysis.groups;
  if (call.args.group) {
    const g = await resolveGroup(env, call.args.group);
    groups = groups.filter(
      (x) =>
        x.groupLabel === g.label ||
        x.groupKey.endsWith("sectionId" in g ? g.sectionId : g.batchId),
    );
    if (!groups.length)
      return part(call.tool, {
        title: fill(t.toppersTitle, { exam: exam?.label ?? "" }),
        lines: [fill(t.groupNoResults, { group: g.label })],
      });
  }
  const students = [];
  for (const g of groups)
    for (const s of await listAnalysedStudents(
      env.db,
      env.context,
      analysis.examinationId,
      g.groupKey,
    ))
      students.push({ ...s, group: g.groupLabel });
  const ranked = students
    .filter((s) => s.percent !== null)
    .sort(
      (a, b) =>
        Number(b.percent) - Number(a.percent) ||
        a.fullName.localeCompare(b.fullName),
    );
  const limit = call.args.limit ?? 10;
  return part(call.tool, {
    title: fill(t.toppersTitle, { exam: analysis.name }),
    table: table(
      [t.col.rank, t.col.student, t.col.group, t.col.percent],
      ranked.slice(0, limit).map((s, i) => [
        String(i + 1),
        {
          text: s.fullName,
          href: `/admin/exams/analysis/student/${s.enrollmentId}`,
        },
        s.group,
        pct(s.percent),
      ]),
      ranked.length,
    ),
    source: screenLink(
      env,
      "exam-analysis",
      {},
      { exam: analysis.examinationId },
    ),
  });
}

export async function marksPending(
  env: ToolEnv,
  call: CallOf<"marksPending">,
): Promise<AssistantPart> {
  const { t } = env;
  const missing = await missingMarks(env.db, env.context, env.today, {
    branchId: null,
    programId: null,
  });
  if (!missing) throw new AccessDeniedError();
  const queue =
    can(env.context, "exams.approve") || can(env.context, "exams.publish")
      ? await listReviewQueue(env.db, env.context)
      : [];
  const toApprove = queue.filter((q) => q.status === "submitted").length;
  const toPublish = queue.filter((q) => q.status === "in_review").length;
  return part(call.tool, {
    title: t.marksPendingTitle,
    lines: [
      fill(t.marksPendingLine, {
        missing: missing.length,
        approve: toApprove,
        publish: toPublish,
      }),
    ],
    table: table(
      [t.col.exam, t.col.subject, t.col.group, t.col.teacher, t.col.status],
      [
        ...missing.map((m) => [
          m.examinationName,
          m.subjectName,
          m.groupName,
          m.teacherName ?? "—",
          m.state === "draft" ? t.sheetDraft : t.sheetNone,
        ]),
        ...queue.map((q) => [
          q.examName,
          q.subjectName,
          q.groupLabel,
          "—",
          {
            text:
              q.status === "submitted" ? t.sheetToApprove : t.sheetToPublish,
            href: `/admin/exams/sheets/${q.sheetId}`,
          },
        ]),
      ],
      missing.length + queue.length,
    ),
    source: screenLink(env, "command-centre"),
    more: links(screenLink(env, "exams")),
    facts: {
      sheetsMissing: missing.length,
      sheetsToApprove: toApprove,
      sheetsToPublish: toPublish,
    },
  });
}

export async function resultsUnpublished(
  env: ToolEnv,
  call: CallOf<"resultsUnpublished">,
): Promise<AssistantPart> {
  const { t } = env;
  const r = await resultsNow(env.db, env.context, env.today, {
    branchId: null,
    programId: null,
  });
  if (!r) throw new AccessDeniedError();
  return part(call.tool, {
    title: t.resultsWaitingTitle,
    lines: [
      fill(t.resultsWaitingLine, {
        review: r.awaitingReview ?? "—",
        publish: r.awaitingPublication ?? "—",
        failed: r.failedMessages ?? "—",
      }),
    ],
    source: screenLink(env, "exams"),
    more: links(screenLink(env, "result-publishing")),
    facts: {
      awaitingReview: r.awaitingReview ?? 0,
      awaitingPublication: r.awaitingPublication ?? 0,
      failedMessages: r.failedMessages ?? 0,
    },
  });
}

export async function reportCardsPending(
  env: ToolEnv,
  call: CallOf<"reportCardsPending">,
): Promise<AssistantPart> {
  const { t } = env;
  if (!can(env.context, "exams.read")) throw new AccessDeniedError();
  const exam = call.args.exam
    ? await resolveExam(env, call.args.exam, { publishedOnly: true })
    : null;
  const rows = await env.db.execute<{
    exam: string;
    label: string;
    students: string;
  }>(sql`
    select e.name as exam,
      coalesce(c.name || ' ' || sec.name, co.name || ' – ' || b.name) as label,
      p.student_count::text as students
    from result_publications p
    join examinations e on e.tenant_id = p.tenant_id and e.id = p.examination_id
    left join school_sections sec on sec.tenant_id = p.tenant_id and sec.id = p.section_id
    left join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
    left join coaching_batches b on b.tenant_id = p.tenant_id and b.id = p.batch_id
    left join coaching_courses co on co.tenant_id = b.tenant_id and co.id = b.course_id
    where p.tenant_id = ${env.context.tenantId} and p.status in ('published', 'corrected')
      and p.superseded_at is null and p.withdrawn_at is null
      and ${branchIn(env.context, sql`p.branch_id`)}
      ${exam ? sql`and p.examination_id = ${exam.id}::uuid` : sql``}
      and not exists (select 1 from report_cards rc where rc.tenant_id = p.tenant_id and rc.examination_id = p.examination_id
        and (rc.section_id = p.section_id or rc.batch_id = p.batch_id))
    order by p.published_at desc
    limit 200`);
  return part(call.tool, {
    title: t.reportCardsTitle,
    lines: [
      rows.rows.length
        ? fill(t.reportCardsLine, { count: rows.rows.length })
        : t.reportCardsNone,
    ],
    table: table(
      [t.col.exam, t.col.group, t.col.students],
      rows.rows.map((r) => [r.exam, r.label, r.students]),
      rows.rows.length,
    ),
    source: screenLink(env, "report-cards"),
    facts: { groupsWithoutCards: rows.rows.length },
  });
}
