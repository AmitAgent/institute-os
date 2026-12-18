import type { TextRequest } from "@/integrations/ai-providers";
import type { AnswerLanguage } from "./prompt";

/**
 * The optional “AI summary” (Phase 52, ADR-0060; owner switch, off by default). The model gets fixed instructions and
 * NUMBERS ONLY: counts and totals under fixed key names that the server chose (money in rupees). Never names, phones,
 * ids or student data. Its text is shown under the server's own answer, marked “AI summary”, and never replaces it.
 */
export const SUMMARY_SYSTEM = `You write a very short spoken-style summary for the owner of a school or coaching institute.
You get only counts and totals with fixed names (tool.key: number; keys ending in Rupees are Indian rupees, Percent are %).
Write at most two short sentences, using only these numbers. Do not invent anything, do not add advice, names or
lists, and do not mention the key names. Plain text only.`;

export function summaryRequest(
  facts: Record<string, number>,
  language: AnswerLanguage,
): TextRequest {
  const lines = Object.entries(facts)
    .slice(0, 40)
    .map(([key, value]) =>
      /Paise$/.test(key)
        ? `${key.replace(/Paise$/, "Rupees")}: ${Math.round(value / 100)}`
        : `${key}: ${Math.round(value * 100) / 100}`,
    )
    .filter((line) => /^[A-Za-z.]{1,80}: -?\d+(\.\d+)?$/.test(line));
  return {
    system: SUMMARY_SYSTEM,
    prompt: `Language: ${language === "hi" ? "Hindi (Devanagari)" : "English"}\n${lines.join("\n")}`,
    maxOutputTokens: 120,
    temperature: 0,
  };
}

/** One short paragraph of plain text, or null. */
export function cleanSummary(text: string): string | null {
  const clean = text
    .replace(/[<>{}`*#_[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
  return clean.length ? clean : null;
}
