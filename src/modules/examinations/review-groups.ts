import { compareClassNames } from "@/lib/text";
import type { ReviewItem } from "./workflow";

export type ReviewFilter = { group?: string; status?: string };

export type ReviewExam = {
  name: string;
  sheets: ReviewItem[];
  /** How many of them wait for approval, and how many for publication. */
  toApprove: number;
  toPublish: number;
};

/**
 * The waiting sheets under the examination they belong to (Phase 106). An institute sets up one examination for each
 * class, so those with the same name are one here: "Unit Test 2" of every class. The examination that has waited longest
 * comes first; inside it, classes are in school order.
 */
export function groupReviewQueue(
  queue: readonly ReviewItem[],
  filter: ReviewFilter = {},
): ReviewExam[] {
  const exams = new Map<string, ReviewExam>();
  for (const item of queue) {
    if (filter.group && item.groupKey !== filter.group) continue;
    if (filter.status && item.status !== filter.status) continue;
    const key = item.examName.trim().replace(/\s+/g, " ").toLowerCase();
    let exam = exams.get(key);
    if (!exam) {
      exam = {
        name: item.examName.trim(),
        sheets: [],
        toApprove: 0,
        toPublish: 0,
      };
      exams.set(key, exam);
    }
    exam.sheets.push(item);
    if (item.status === "submitted") exam.toApprove += 1;
    else exam.toPublish += 1;
  }
  for (const exam of exams.values())
    exam.sheets.sort(
      (a, b) =>
        compareClassNames(a.groupLabel, b.groupLabel) ||
        a.branchName.localeCompare(b.branchName) ||
        a.subjectName.localeCompare(b.subjectName),
    );
  return [...exams.values()];
}

/** The classes and batches in the queue, for the filter. A name that two branches share carries its branch. */
export function reviewGroups(
  queue: readonly ReviewItem[],
): { value: string; label: string }[] {
  const byKey = new Map(queue.map((q) => [q.groupKey, q]));
  const times = new Map<string, number>();
  for (const q of byKey.values())
    times.set(q.groupLabel, (times.get(q.groupLabel) ?? 0) + 1);
  return [...byKey.values()]
    .map((q) => ({
      value: q.groupKey,
      label:
        times.get(q.groupLabel)! > 1
          ? `${q.groupLabel} · ${q.branchName}`
          : q.groupLabel,
    }))
    .sort((a, b) => compareClassNames(a.label, b.label));
}
