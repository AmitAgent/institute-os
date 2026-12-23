import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import type { LearningNoteItem } from "@/lib/db/schema/interventions";
import type { JobHandler, JobOutcome } from "@/jobs/runner";
import { deliver, type Providers } from "./deliver";

/**
 * Sends one weekly learning note to ONE guardian (Phase 64, ADR-0069). Runs in the job runner, never in the request.
 * The words were fixed when the note was made; at send time the owner's switch must still be on (`switched_off`), and
 * `deliver` checks the guardian link, opt-outs and quiet hours again. Fixed template, Hindi then English: what was
 * taught, and the teachers' tips. No marks, ranks or comparisons.
 */
export function learningNoteText(
  items: LearningNoteItem[],
  institute: string,
): { hindi: string; english: string; summary: string } {
  const children = [...new Set(items.map((i) => i.child))];
  const lines = (lang: "hi" | "en") =>
    children.flatMap((child) => {
      const mine = items.filter((i) => i.child === child);
      return [
        `${child}:`,
        ...mine.map((i) => {
          const tip = lang === "hi" ? i.tipHi || i.tipEn : i.tipEn || i.tipHi;
          return `• ${i.subject}: ${i.concept}${tip ? ` — ${tip}` : ""}`;
        }),
      ];
    });
  const hindi = [
    "इस हफ़्ते कक्षा में क्या पढ़ाया गया, और घर पर आप कैसे मदद कर सकते हैं:",
    ...lines("hi"),
  ].join("\n");
  const english = [
    "What was taught this week, and how you can help at home:",
    ...lines("en"),
  ].join("\n");
  const summary = items
    .map((i) => `${i.child}: ${i.concept}`)
    .join("; ")
    .slice(0, 900);
  return { hindi, english, summary: `${summary} — ${institute}` };
}

export function learningNoteHandler(
  providers: Providers,
  now: () => Date = () => new Date(),
): JobHandler {
  return async (db: Database, job): Promise<JobOutcome> => {
    if (job.resourceType !== "weekly_learning_note")
      return { kind: "give_up", code: "bad_resource" };
    const rows = await db.execute<{
      student_id: string;
      guardian_id: string;
      week_start: string;
      items: LearningNoteItem[];
      on: boolean;
      institute_name: string;
    }>(sql`
      select n.student_id, n.guardian_id, n.week_start::text, n.items,
        coalesce((select f.enabled from institute_feature_flags f
          where f.tenant_id = n.tenant_id and f.key = 'education.parent_notes'), false) as on,
        t.name as institute_name
      from weekly_learning_notes n
      join tenants t on t.id = n.tenant_id
      where n.tenant_id = ${job.tenantId} and n.id = ${job.resourceId}`);
    const n = rows.rows[0];
    if (!n || job.event !== "learning_note")
      return { kind: "give_up", code: "notification_missing" };
    if (!n.on) return { kind: "give_up", code: "switched_off" };
    const words = learningNoteText(n.items, n.institute_name);
    return deliver(db, job, {
      providers,
      studentId: n.student_id,
      guardianId: n.guardian_id,
      at: now(),
      content: {
        parameters: [n.week_start, words.summary, n.institute_name],
        subject: `This week's learning (${n.week_start})`,
        text: [words.hindi, words.english, `— ${n.institute_name}`].join(
          "\n\n",
        ),
      },
    });
  };
}
