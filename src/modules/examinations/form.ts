import {
  COACHING_TEST_CATEGORIES,
  SCHOOL_EXAM_CATEGORIES,
} from "@/lib/db/schema";

/** "91 A1" per line → bands. Anything unreadable is passed through for the validator to reject with a message. */
export function bandsFromText(
  text: string,
): { minPercent: string; grade: string }[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [minPercent = "", ...rest] = line.replace(/%/g, " ").split(/\s+/);
      return { minPercent, grade: rest.join(" ") };
    });
}

export const bandsToText = (bands: { minPercent: string; grade: string }[]) =>
  bands.map((b) => `${Number(b.minPercent)} ${b.grade}`).join("\n");

export const examCategoryChoices = (
  labels: Record<string, string>,
  kinds: { school: string; coaching: string },
) => [
  ...SCHOOL_EXAM_CATEGORIES.map((c) => ({
    value: c,
    label: `${kinds.school}: ${labels[c]}`,
  })),
  ...COACHING_TEST_CATEGORIES.map((c) => ({
    value: c,
    label: `${kinds.coaching}: ${labels[c]}`,
  })),
];

/** "45.50" → "45.5", "50.00" → "50". */
export const plainNumber = (value: string | null) =>
  value === null ? "" : String(Number(value));
