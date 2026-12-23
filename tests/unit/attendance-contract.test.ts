import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Phase 67: the attendance and absence-message contract (docs/development/attendance-contract.md). These tests are
 * the regression suite every continuity phase (68 to 73) must keep green; this file fails if any of them is removed,
 * renamed or skipped.
 */
const CONTRACT: Record<string, string[]> = {
  "tests/integration/attendance.test.ts": [
    "freezes a submitted session and its marks; nothing is ever deleted",
    "lists only the groups a teacher may mark today",
    "refuses other teachers, an ended assignment, the owner, another institute and a future date",
    "opening the same sitting twice gives the same session",
    "only teachers of the group and reviewers in its branch can read a session; others get null",
    "saves a partial draft, refuses an incomplete submit, then submits and freezes",
    "refuses students who are not in the group: another section, or a coaching enrollment",
    "marks a coaching batch from its open assignments",
    "someone without attendance.manage cannot save or submit",
    "the owner corrects with a reason; before, after, who and why are kept in order",
    "refuses a correction without a reason, with no change, or on a draft",
    "only the owner corrects by default; another institute and malformed ids learn nothing",
  ],
  "tests/integration/phase39.test.ts": [
    "off: the button is refused and submitting queues nothing",
    "button: nothing on submit; the button queues for absent students only",
    "auto: submitting queues at once, as the submitter",
    "button with the Absence switch off is refused clearly",
    "opted-out, unverified and unreachable guardians are skipped and shown so",
    "double clicks, concurrent clicks and job re-runs give one message per guardian",
    "the per-student button resends only after a failure",
    "a draft register cannot send",
    "a teacher only for their own groups; no permission, no send; other institutes learn nothing",
    "absent corrected to present: no absence message if not yet sent, and a correction to those told",
    "lets a submitted register take the alert stamp once and nothing else; alerts keep their identity",
  ],
  "tests/integration/phase21.test.ts": [
    "a guardian sees only their linked child's submitted attendance; any other id is null",
    "a link without attendance, a revoked link or a hidden enrollment shows nothing",
    "staff accounts get nothing from the parent layer",
  ],
  "tests/integration/phase67.test.ts": [
    "the register lists students by name, with the admission number",
    "the sheet keeps the fields the register and the card read",
  ],
};

describe("attendance contract (Phase 67)", () => {
  for (const [file, titles] of Object.entries(CONTRACT))
    it(`${file} keeps its contract tests, none skipped`, () => {
      const source = readFileSync(file, "utf8");
      expect(source).not.toMatch(
        /\b(it|describe|test)\.(skip|only|todo)\b|\bx(it|describe)\(/,
      );
      for (const title of titles)
        expect(source, title).toContain(`it("${title}"`);
    });

  it("the absence flow and the register services keep their entry points", () => {
    const alerts = readFileSync(
      "src/modules/attendance/absence-alerts.ts",
      "utf8",
    );
    for (const fn of [
      "sendAbsenceAlerts",
      "queueAbsenceAlertsOnSubmit",
      "queueAbsenceCorrection",
    ])
      expect(alerts).toContain(`export async function ${fn}(`);
    expect(alerts).toContain("absence:${");
    const sessions = readFileSync("src/modules/attendance/sessions.ts", "utf8");
    expect(sessions).toContain(".orderBy(asc(stu.fullName), asc(en.id))");
  });
});
