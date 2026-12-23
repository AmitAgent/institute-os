import type { ImpactAudience, ImpactMeasure } from "@/lib/db/schema/impact";

/**
 * Pure rules of the impact pilot (Phase 65, ADR-0070): which measures the system works out from its own records and
 * which are entered from a dated record, the smallest group whose answers may be shown, and the fixed feedback
 * questions.
 */

/** Fewer answers than this in a group, and the group's answers are not shown (nor its comments). */
export const MIN_GROUP = 5;
/** Fewer pieces of data than this, and a computed measure records "too few" instead of a number. */
export const MIN_SAMPLE = 5;

export type MeasureInfo = {
  area: "learning" | "teacher" | "office" | "institute";
  unit: "percent" | "per_week" | "minutes" | "hours" | "scale" | "rupees";
  computed: boolean;
  /** Whether a bigger number is better (for the report's "went up / went down" words). */
  higherIsBetter: boolean;
};

export const MEASURE_INFO: Record<ImpactMeasure, MeasureInfo> = {
  check_understood_share: {
    area: "learning",
    unit: "percent",
    computed: true,
    higherIsBetter: true,
  },
  retention_understood_share: {
    area: "learning",
    unit: "percent",
    computed: true,
    higherIsBetter: true,
  },
  lesson_records_per_week: {
    area: "teacher",
    unit: "per_week",
    computed: true,
    higherIsBetter: true,
  },
  lesson_record_minutes: {
    area: "teacher",
    unit: "minutes",
    computed: false,
    higherIsBetter: false,
  },
  parent_requests_per_week: {
    area: "office",
    unit: "per_week",
    computed: true,
    higherIsBetter: false,
  },
  report_hours_per_week: {
    area: "office",
    unit: "hours",
    computed: false,
    higherIsBetter: false,
  },
  exam_average_percent: {
    area: "institute",
    unit: "percent",
    computed: false,
    higherIsBetter: true,
  },
  teacher_concept_confidence: {
    area: "institute",
    unit: "scale",
    computed: true,
    higherIsBetter: true,
  },
  // Phase 73 (ADR-0078). Entered numbers name the dated record they come from; the system never guesses them.
  attendance_marking_minutes: {
    area: "teacher",
    unit: "minutes",
    computed: false,
    higherIsBetter: false,
  },
  attendance_card_useful: {
    area: "teacher",
    unit: "scale",
    computed: false,
    higherIsBetter: true,
  },
  support_improved_share: {
    area: "learning",
    unit: "percent",
    computed: true,
    higherIsBetter: true,
  },
  student_experience: {
    area: "learning",
    unit: "scale",
    computed: false,
    higherIsBetter: true,
  },
  parent_update_delivered_share: {
    area: "office",
    unit: "percent",
    computed: true,
    higherIsBetter: true,
  },
  parent_update_useful: {
    area: "office",
    unit: "scale",
    computed: false,
    higherIsBetter: true,
  },
  support_requests_per_week: {
    area: "institute",
    unit: "per_week",
    computed: false,
    higherIsBetter: false,
  },
  running_cost_rupees: {
    area: "institute",
    unit: "rupees",
    computed: false,
    higherIsBetter: false,
  },
};

export const FEEDBACK_QUESTIONS: Record<ImpactAudience, readonly string[]> = {
  teacher: [
    "I know which concepts my class has not understood.",
    "Recording what I taught takes little of my time.",
    "The insights help me decide what to do next.",
  ],
  student: [
    "I understand what I got wrong in practice.",
    "Practice helps me learn.",
    "The feedback on my answers is kind and useful.",
  ],
};

/** Days in a window, inclusive. */
export function daysIn(from: string, to: string): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.floor(ms / 86_400_000) + 1;
}

export type Computed =
  | { value: number; sampleSize: number }
  | { value: null; sampleSize: number; missingReason: "no_data" | "too_few" };

/** A share in percent, or why there is none. */
export function share(part: number, whole: number): Computed {
  if (whole === 0)
    return { value: null, sampleSize: 0, missingReason: "no_data" };
  if (whole < MIN_SAMPLE)
    return { value: null, sampleSize: whole, missingReason: "too_few" };
  return { value: round2((100 * part) / whole), sampleSize: whole };
}

/** A count per week over the window (the count itself is the sample). */
export function perWeek(count: number, days: number): Computed {
  if (count === 0) return { value: 0, sampleSize: 0 };
  return { value: round2((count * 7) / Math.max(days, 1)), sampleSize: count };
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

export type GroupSummary = {
  groupKey: string;
  responses: number;
  /** Null when the group is below the minimum: nothing about it is shown. */
  means: number[] | null;
  comments: string[];
};

/**
 * Answers summarised per group, with every group below {@link MIN_GROUP} suppressed (count only, as "fewer than N"),
 * and the overall result shown only when the shown groups together reach the minimum. Comments come only from shown
 * groups, sorted so their order says nothing about who wrote them.
 */
export function summariseFeedback(
  rows: { groupKey: string; answers: number[]; comment: string | null }[],
  questions: number,
): {
  groups: GroupSummary[];
  overall: { responses: number; means: number[] } | null;
  hiddenResponses: number;
} {
  const byGroup = new Map<string, typeof rows>();
  for (const r of rows) {
    const list = byGroup.get(r.groupKey) ?? [];
    list.push(r);
    byGroup.set(r.groupKey, list);
  }
  const mean = (list: typeof rows) =>
    Array.from({ length: questions }, (_, q) => {
      const values = list
        .map((r) => r.answers[q])
        .filter((v): v is number => typeof v === "number");
      return values.length
        ? round2(values.reduce((a, b) => a + b, 0) / values.length)
        : 0;
    });
  const groups: GroupSummary[] = [];
  const shown: typeof rows = [];
  let hidden = 0;
  for (const [groupKey, list] of [...byGroup].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (list.length < MIN_GROUP) {
      hidden += list.length;
      groups.push({
        groupKey,
        responses: list.length,
        means: null,
        comments: [],
      });
      continue;
    }
    shown.push(...list);
    groups.push({
      groupKey,
      responses: list.length,
      means: mean(list),
      comments: list
        .map((r) => r.comment)
        .filter((c): c is string => Boolean(c))
        .sort((a, b) => a.localeCompare(b)),
    });
  }
  return {
    groups,
    overall:
      shown.length >= MIN_GROUP
        ? { responses: shown.length, means: mean(shown) }
        : null,
    hiddenResponses: hidden,
  };
}
