import "server-only";
import type { Database } from "@/lib/db";
import { writeAuditLog } from "@/modules/audit";
import type { AccessContext } from "@/modules/identity-access/policy";
import { renderWorksheetPdf, type Block } from "./activity-pdf";
import { getReport, type ReportView } from "./impact";

/**
 * The impact report as a PDF (Phase 65, ADR-0070): the owner's words and the numbers copied when the report was made.
 * Owner only; every export is audited.
 */
const MEASURE_NAMES: Record<string, string> = {
  check_understood_share: "Explanation and application checks understood (%)",
  retention_understood_share: "Retention checks understood (%)",
  lesson_records_per_week: "Lesson records per week",
  lesson_record_minutes: "Minutes to record a lesson",
  parent_requests_per_week: "Parent requests per week",
  report_hours_per_week: "Office hours on reports per week",
  exam_average_percent: "Exam average (%)",
  teacher_concept_confidence:
    "Teachers: “I know which concepts my class has not understood” (1–5)",
  attendance_marking_minutes:
    "Minutes to mark a register (entered; compare with the Phase 67 baseline)",
  attendance_card_useful:
    "Teachers: the attendance card was useful (1–5, entered)",
  support_improved_share: "Accepted support steps followed by “understood” (%)",
  student_experience:
    "Students: how practice felt (1–5, asked without pressure; entered)",
  parent_update_delivered_share: "Parent updates delivered or read (%)",
  parent_update_useful: "Parents: updates were useful (1–5, entered)",
  support_requests_per_week:
    "Support requests per week (entered from your log)",
  running_cost_rupees:
    "Running cost in the window, ₹ (entered: hosting, messages, AI)",
};

export const measureName = (key: string) => MEASURE_NAMES[key] ?? key;

const valueText = (r: {
  value: number | null;
  sampleSize: number | null;
  missingReason: string | null;
}) =>
  r.value === null
    ? r.missingReason === "too_few"
      ? "too few to show"
      : "no data"
    : `${r.value}${r.sampleSize !== null ? ` (n = ${r.sampleSize})` : ""}`;

export function reportBlocks(report: ReportView): Block[] {
  const n = report.numbers;
  const label = (k: string) => report.groupLabels[k] ?? k;
  const blocks: Block[] = [
    { kind: "title", text: `Impact report: ${n.evaluation.title}` },
    { kind: "muted", text: n.evaluation.question },
    {
      kind: "muted",
      text: `Pilot: ${n.evaluation.groups.map(label).join(", ")}${
        n.evaluation.comparison.length
          ? ` · Compared with: ${n.evaluation.comparison.map(label).join(", ")}`
          : ""
      }`,
    },
    {
      kind: "muted",
      text: `Baseline ${n.evaluation.baseline.from} to ${n.evaluation.baseline.to} · Follow-up ${n.evaluation.followUp.from} to ${n.evaluation.followUp.to} · ${report.status === "final" ? "Final" : "Draft"}${
        n.evaluation.changes
          ? ` · Cohort or measures changed ${n.evaluation.changes} time(s) after the start`
          : ""
      }`,
    },
    { kind: "heading", text: "What improved" },
    { kind: "text", text: report.improved || "Nothing is claimed." },
    { kind: "heading", text: "What did not improve" },
    { kind: "text", text: report.notImproved },
    { kind: "heading", text: "What is uncertain" },
    { kind: "text", text: report.uncertain || "—" },
    { kind: "heading", text: "Known limits of the comparison" },
    { kind: "text", text: report.limits },
    { kind: "heading", text: "Numbers (as recorded)" },
  ];
  for (const m of n.measures) {
    blocks.push({ kind: "text", text: measureName(m.measure) });
    if (!m.rows.length)
      blocks.push({ kind: "muted", text: "   Not recorded." });
    for (const r of m.rows)
      blocks.push({
        kind: "muted",
        text: `   ${r.phase === "baseline" ? "Baseline" : "Follow-up"}${
          n.evaluation.design === "comparison" ? ` · ${r.arm}` : ""
        }: ${valueText(r)} · ${r.source}`,
      });
  }
  const rel = n.reliability;
  blocks.push(
    { kind: "heading", text: "Reliability and workload (follow-up window)" },
    {
      kind: "muted",
      text: `Messages queued ${rel.jobs}, failed ${rel.failedJobs} · AI cost per student per month ${
        rel.aiCentsPerStudentMonth === null
          ? "—"
          : `${rel.aiCentsPerStudentMonth} US cents`
      } · Questions the assistant could not answer ${rel.unansweredAssistantQuestions} · Uptime ${
        rel.uptimePercent === null ? "not entered" : `${rel.uptimePercent}%`
      } · Support requests ${rel.supportRequests ?? "not entered"}`,
    },
    {
      kind: "heading",
      text: "Feedback (groups under 5 answers are not shown)",
    },
  );
  for (const f of n.feedback) {
    blocks.push({
      kind: "text",
      text: `${f.audience === "teacher" ? "Teachers" : "Students"}, ${
        f.phase === "baseline" ? "baseline" : "follow-up"
      }: ${f.total} answers${f.hiddenResponses ? `, ${f.hiddenResponses} in small groups not shown` : ""}`,
    });
    if (f.overall)
      f.questions.forEach((q, i) =>
        blocks.push({
          kind: "muted",
          text: `   ${q} ${f.overall!.means[i]} / 5`,
        }),
      );
    else blocks.push({ kind: "muted", text: "   Too few answers to show." });
  }
  return blocks;
}

export async function downloadImpactReport(
  db: Database,
  context: AccessContext,
  reportId: string,
): Promise<{ bytes: Buffer; fileName: string } | null> {
  const report = await getReport(db, context, reportId);
  if (!report) return null;
  const bytes = await renderWorksheetPdf(
    `Impact report: ${report.numbers.evaluation.title}`,
    [reportBlocks(report)],
    report.finalisedAt ?? report.createdAt,
  );
  await writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action: "impact_report.exported",
    resourceType: "impact_report",
    resourceId: report.id,
    newValues: { status: report.status },
    requestId: context.requestId ?? null,
  });
  return { bytes, fileName: `impact-report-${report.id.slice(0, 8)}.pdf` };
}
