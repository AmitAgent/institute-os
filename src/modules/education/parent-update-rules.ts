import type {
  ParentUpdateLanguage,
  ParentUpdateType,
} from "@/lib/db/schema/parent-updates";

/**
 * Pure rules for parent updates (Phase 73, ADR-0078): the wording check, the frequency cap and the message text.
 * No database here, so the rules are unit-tested on their own.
 */

/** Defaults when the institute has saved nothing for a type: off, with these caps. */
export const TYPE_DEFAULTS: Record<
  ParentUpdateType,
  { minDaysBetween: number; language: ParentUpdateLanguage }
> = {
  progress: { minDaysBetween: 14, language: "both" },
  milestone: { minDaysBetween: 7, language: "both" },
};

export type WordingProblem = "comparison" | "label" | "machine_as_fact";

/**
 * Words that compare a child with other children, label the child, or present what a system "thinks" as a fact.
 * A teacher rewrites the update when one is found; nothing is sent with them.
 */
const PATTERNS: Record<WordingProblem, RegExp[]> = {
  comparison: [
    /\brank(ed|s|ing)?\b/i,
    /\btopper\b/i,
    /\bclass average\b/i,
    /\baverage of the class\b/i,
    /\bpercentile\b/i,
    /\bposition in (the )?class\b/i,
    /\b(first|last|bottom|top) (in|of) (the )?class\b/i,
    /\bthan (the )?(other|others|rest|classmates|his classmates|her classmates|their classmates)\b/i,
    /\bcompared (to|with) (other|others|classmates|the class)\b/i,
    /\bbehind (the )?(others|class|classmates)\b/i,
    /रैंक/,
    /टॉपर/,
    /(बाकी|दूसरे|अन्य) बच्चों (से|की तुलना)/,
  ],
  label: [
    /\bweak (student|child|learner)\b/i,
    /\bweakest\b/i,
    /\bslow learner\b/i,
    /\bgifted\b/i,
    /\blazy\b/i,
    /\bdull\b/i,
    /\bstupid\b/i,
    /\bduffer\b/i,
    /कमज़ोर (बच्चा|बच्ची|छात्र)/,
    /आलसी/,
  ],
  machine_as_fact: [
    /\b(the )?AI (says|thinks|found|shows|predicts|decided)\b/i,
    /\bthe (system|app|algorithm|computer) (says|thinks|found|shows|predicts|decided)\b/i,
    /\baccording to the (system|app|AI|algorithm)\b/i,
    /\bpredicted (score|marks|result)\b/i,
  ],
};

export function checkWording(...texts: string[]): WordingProblem[] {
  const found = new Set<WordingProblem>();
  for (const text of texts)
    for (const [problem, patterns] of Object.entries(PATTERNS) as [
      WordingProblem,
      RegExp[],
    ][])
      if (patterns.some((p) => p.test(text))) found.add(problem);
  return [...found];
}

/** Whether a guardian may get another update of this type: none queued for them in the last `minDaysBetween` days. */
export function withinCap(
  lastQueuedAt: Date | null,
  minDaysBetween: number,
  now: Date,
): boolean {
  if (!lastQueuedAt) return true;
  return now.getTime() - lastQueuedAt.getTime() >= minDaysBetween * 86_400_000;
}

const HEAD = {
  progress: {
    en: (child: string) => `An update about ${child}'s learning:`,
    hi: (child: string) => `${child} की पढ़ाई के बारे में:`,
  },
  milestone: {
    en: (child: string) => `Something ${child} can now do:`,
    hi: (child: string) => `${child} अब यह कर सकते हैं:`,
  },
} as const;

/**
 * The message: a fixed heading in the institute's chosen language(s), the teacher's own words unchanged, and the
 * "how to help" line when there is one. No marks, ranks or comparisons are ever added.
 */
export function parentUpdateText(input: {
  type: ParentUpdateType;
  language: ParentUpdateLanguage;
  child: string;
  body: string;
  howToHelp: string;
  institute: string;
}): { text: string; summary: string } {
  const parts: string[] = [];
  const langs: ("hi" | "en")[] =
    input.language === "both" ? ["hi", "en"] : [input.language];
  parts.push(langs.map((l) => HEAD[input.type][l](input.child)).join("\n"));
  parts.push(input.body.trim());
  if (input.howToHelp.trim())
    parts.push(
      `${langs
        .map((l) =>
          l === "hi"
            ? "घर पर आप ऐसे मदद कर सकते हैं:"
            : "How you can help at home:",
        )
        .join(" / ")} ${input.howToHelp.trim()}`,
    );
  parts.push(`— ${input.institute}`);
  const summary = `${input.child}: ${input.body.trim()}`.slice(0, 900);
  return { text: parts.join("\n\n"), summary };
}
