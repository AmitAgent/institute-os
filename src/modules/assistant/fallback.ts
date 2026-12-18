import { sql } from "drizzle-orm";
import { can } from "@/modules/identity-access/policy";
import type { ToolEnv } from "./answer";
import type { ToolCall } from "./choice";
import { visibleStudent } from "./resolve";

/**
 * Typo-proofing and a keyword fallback for the assistant (Phase 52.1).
 *
 * 1. `normaliseQuestion` fixes misspelt keywords ("inroment" → "enrollment", "teachr" → "teacher") before the
 *    question goes to the model, by edit distance against a small fixed vocabulary. Names and numbers are left alone.
 * 2. `fallbackCalls` runs only when the model answered {"tool":"none"} or nonsense: plain keyword rules route the
 *    common everyday questions ("all teachers", "enrollment info") to a read tool instead of "I don't know".
 * 3. `examplesFor` builds the "you can ask" chips from this institute's own data, so a chip never names a student
 *    who doesn't exist, and "उसके पापा का नंबर?" only shows when there is a student to point back to.
 */

/** Damerau-free Levenshtein, enough for one-word typos. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    prev = cur;
  }
  return prev[b.length]!;
}

/** Keywords the router understands, with their usual Indian spellings folded in. */
const VOCABULARY: Record<string, string> = {
  enrollment: "enrollment",
  enrolment: "enrollment",
  enrollments: "enrollment",
  enroll: "enrollment",
  enrolled: "enrolled",
  admission: "admission",
  admissions: "admissions",
  teacher: "teacher",
  teachers: "teachers",
  faculty: "faculty",
  attendance: "attendance",
  student: "student",
  students: "students",
  enquiry: "enquiry",
  enquiries: "enquiries",
  inquiry: "enquiry",
  inquiries: "enquiries",
  information: "information",
  defaulters: "defaulters",
  register: "register",
  registers: "registers",
  timetable: "timetable",
  syllabus: "syllabus",
  result: "result",
  results: "results",
  schedule: "schedule",
  absent: "absent",
  present: "present",
  collection: "collection",
  strength: "strength",
};
const KEYS = Object.keys(VOCABULARY);

function fixWord(word: string): string {
  const w = word.toLowerCase();
  if (!/^[a-z]{5,}$/.test(w) || w in VOCABULARY) return word;
  const limit = w.length >= 8 ? 2 : 1; // "weather" must not become "teacher"
  let best: string | null = null;
  let bestD = limit + 1;
  for (const k of KEYS) {
    if (Math.abs(k.length - w.length) > limit) continue;
    const d = editDistance(w, k);
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  }
  return best ? VOCABULARY[best]! : word;
}

/** The question with misspelt keywords corrected. Devanagari, names and numbers pass unchanged. */
export function normaliseQuestion(question: string): string {
  return question.replace(/[A-Za-z]+/g, fixWord);
}

const has = (q: string, re: RegExp) => re.test(q);

/** Keyword routing for the questions the model let fall through. Empty when nothing fits. */
export function fallbackCalls(question: string): ToolCall[] {
  const q = normaliseQuestion(question).toLowerCase();
  const teacher =
    /\b(teachers?|faculty|staff|sirs?|madams?|ma'am)\b|शिक्षक|टीचर|अध्यापक|स्टाफ/;
  const list =
    /\b(all|sab|sabhi|saare|sare|list|names?|naam|kaun kaun|who are)\b|सब|सभी|सारे|नाम|लिस्ट|कौन कौन/;
  if (has(q, teacher) && (has(q, list) || !/\b\d{1,2}\s?[a-z]\b/.test(q)))
    return [{ tool: "teacherOf", args: {} } as ToolCall];
  if (
    has(
      q,
      /\b(enrollment|enrolled|admissions?|strength)\b|दाखिला|दाखिले|एडमिशन|नामांकन/,
    )
  )
    return [
      { tool: "studentStrength", args: { by: "branch" } } as ToolCall,
      { tool: "newAdmissions", args: { period: "this_month" } } as ToolCall,
    ];
  if (has(q, /\b(enquiry|enquiries)\b|पूछताछ|इंक्वायरी/))
    return [{ tool: "enquiryList", args: { status: "open" } } as ToolCall];
  if (
    has(q, /\b(students?|bachche|bacche)\b|विद्यार्थी|बच्चे|छात्र/) &&
    has(q, /\b(how many|kitne|total|count)\b|कितने|कुल/)
  )
    return [{ tool: "studentStrength", args: { by: "branch" } } as ToolCall];
  return [];
}

const PRONOUN_CHIP = "उसके पापा का नंबर?";
const NAME_CHIP = /^Rahul ki fees kitni baaki hai\?$/;

/** The "you can ask" chips with this institute's own student in place of "Rahul", or without name chips. */
export async function examplesFor(
  env: ToolEnv,
  base: readonly string[],
): Promise<string[]> {
  const name = await sampleStudentName(env);
  return base.flatMap((chip) => {
    if (chip === PRONOUN_CHIP) return env.slots.student ? [chip] : [];
    if (NAME_CHIP.test(chip))
      return name ? [`${name} ki fees kitni baaki hai?`] : [];
    return [chip];
  });
}

/** A first name of one student this member may see, for examples. Null when none (or no access). */
export async function sampleStudentName(env: ToolEnv): Promise<string | null> {
  if (env.slots.student) return env.slots.student.label.split(" ")[0] ?? null;
  if (!can(env.context, "students.read")) return null;
  try {
    const rows = await env.db.execute<{ full_name: string }>(sql`
      select s.full_name from students s
      where s.tenant_id = ${env.context.tenantId} and ${visibleStudent(env.context, sql`s.id`)}
      order by s.created_at desc limit 1`);
    const full = rows.rows[0]?.full_name?.trim();
    return full ? full.split(/\s+/)[0]! : null;
  } catch {
    return null;
  }
}
