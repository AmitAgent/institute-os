import { messages } from "@/lib/messages";
import { matchScreen, type HelpTopic } from "@/modules/assistant/screens";

const c = messages.assistant.chips;

/** Screen-specific quick questions first, then the everyday ones (Phase 52). */
const BY_TOPIC: Partial<Record<HelpTopic, string[]>> = {
  dashboard: [c.today, c.settings],
  "command-centre": [c.registers, c.marks, c.staff],
  reports: [c.today, c.defaulters],
  attendance: [c.absent, c.registers],
  students: [c.profile, c.family, c.fees],
  guardians: [c.family],
  enquiries: [c.enquiries, c.followups],
  applications: [c.enquiries],
  "fee-structures": [c.fees, c.defaulters],
  "fee-accounts": [c.profile, c.family],
  "fee-reports": [c.defaulters, c.fees],
  payments: [c.fees],
  "coaching-structure": [c.roster],
  "school-structure": [c.roster],
  "exams-setup": [c.marks],
  marks: [c.marks],
  leave: [c.staff],
  "staff-attendance": [c.staff],
  requests: [c.requests],
  "live-classes": [c.live],
  "content-projects": [c.live],
  carryon: [c.live],
};

const EVERYDAY = [c.today, c.absent, c.fees, c.live, c.how, c.settings];

/** “This student” and “their parents” only make sense when the screen shows one record. */
const NEEDS_RECORD: ReadonlySet<string> = new Set([c.profile, c.family]);

export function quickQuestionsFor(pathname: string): string[] {
  const match = matchScreen(pathname);
  const topic = match?.screen.help;
  const hasRecord = Object.keys(match?.records ?? {}).length > 0;
  const first = ((topic && BY_TOPIC[topic]) ?? []).filter(
    (chip) => hasRecord || !NEEDS_RECORD.has(chip),
  );
  return [...new Set([...first, ...EVERYDAY])].slice(0, 7);
}
