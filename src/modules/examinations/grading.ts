/**
 * Percentage, grade and pass (Phase 22A.2, ADR-0029). Pure: no database, no dates. All arithmetic is on whole
 * hundredths (marks and percentages have two decimals), so there is no floating-point rounding.
 */

export type Band = { minPercent: string; grade: string };

export type PaperRules = {
  maxMarks: string;
  /** The paper's own pass marks, or null to use the scale's pass percentage. */
  passMarks: string | null;
  passPercent: string;
  bands: readonly Band[];
};

export type MarkInput = { absent: boolean; marks: string | null };

export type Evaluation =
  | { state: "not_entered" }
  | { state: "absent"; grade: "AB"; passed: false }
  | {
      state: "marked";
      marks: string;
      percent: string;
      grade: string;
      passed: boolean;
    };

/** "45.5" → 4550. Throws on anything that is not a non-negative number with at most two decimals. */
export function toHundredths(value: string): number {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) throw new Error(`not a two-decimal number: ${value}`);
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** 4550 → "45.5"; 5000 → "50"; 3333 → "33.33". */
export function fromHundredths(value: number): string {
  const whole = Math.floor(value / 100);
  const part = value % 100;
  if (part === 0) return String(whole);
  return `${whole}.${String(part).padStart(2, "0").replace(/0$/, "")}`;
}

/** Percentage in hundredths, rounded half up: obtained ÷ maximum × 100. */
export function percentHundredths(obtained: number, maximum: number): number {
  if (maximum <= 0) throw new Error("maximum must be positive");
  // obtained/maximum × 10000 hundredths-of-a-percent, rounded half up in whole numbers.
  return Math.floor((obtained * 10000 * 2 + maximum) / (2 * maximum));
}

/** The grade of the highest band at or below the percentage (hundredths). */
export function gradeFor(percent: number, bands: readonly Band[]): string {
  let best: { min: number; grade: string } | null = null;
  for (const band of bands) {
    const min = toHundredths(band.minPercent);
    if (min <= percent && (best === null || min > best.min))
      best = { min, grade: band.grade };
  }
  if (!best) throw new Error("the scale has no band for this percentage");
  return best.grade;
}

export function evaluate(
  mark: MarkInput | null,
  rules: PaperRules,
): Evaluation {
  if (
    mark === null ||
    (!mark.absent && (mark.marks === null || mark.marks === ""))
  )
    return { state: "not_entered" };
  if (mark.absent) return { state: "absent", grade: "AB", passed: false };
  const obtained = toHundredths(mark.marks!);
  const maximum = toHundredths(rules.maxMarks);
  const percent = percentHundredths(obtained, maximum);
  const passed =
    rules.passMarks !== null
      ? obtained >= toHundredths(rules.passMarks)
      : percent >= toHundredths(rules.passPercent);
  return {
    state: "marked",
    marks: fromHundredths(obtained),
    percent: fromHundredths(percent),
    grade: gradeFor(percent, rules.bands),
    passed,
  };
}

/** A student's total over papers. An absence counts as 0 out of the paper's maximum; papers not entered are left out. */
export function total(papers: { mark: MarkInput | null; maxMarks: string }[]): {
  obtained: string;
  maximum: string;
  percent: string | null;
  counted: number;
} {
  let obtained = 0;
  let maximum = 0;
  let counted = 0;
  for (const p of papers) {
    if (
      p.mark === null ||
      (!p.mark.absent && (p.mark.marks === null || p.mark.marks === ""))
    )
      continue;
    counted += 1;
    maximum += toHundredths(p.maxMarks);
    if (!p.mark.absent) obtained += toHundredths(p.mark.marks!);
  }
  return {
    obtained: fromHundredths(obtained),
    maximum: fromHundredths(maximum),
    percent:
      maximum === 0
        ? null
        : fromHundredths(percentHundredths(obtained, maximum)),
    counted,
  };
}
