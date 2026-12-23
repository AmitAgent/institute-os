import { ZodError } from "zod";
import { EducationAiBudgetError } from "./ai";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import {
  InsightInputError,
  InsightNotFoundError,
  InsightStateError,
} from "./insights";

/**
 * Turns an insights error into a short code for the page (Phase 63). Codes, not text, travel in the address; anything
 * unexpected is rethrown so it reaches the error log.
 */
export const INSIGHT_NOTICE_CODES = [
  "missing",
  "decided",
  "input",
  "off",
  "ai",
] as const;
export type InsightNoticeCode = (typeof INSIGHT_NOTICE_CODES)[number];

export function insightNotice(error: unknown): InsightNoticeCode {
  if (error instanceof InsightNotFoundError) return "missing";
  if (error instanceof InsightStateError) return "decided";
  if (error instanceof InsightInputError || error instanceof ZodError)
    return "input";
  if (error instanceof FeatureOffError) return "off";
  if (error instanceof EducationAiBudgetError) return "ai";
  throw error;
}

export const asInsightNotice = (value: unknown): InsightNoticeCode | null =>
  typeof value === "string" &&
  (INSIGHT_NOTICE_CODES as readonly string[]).includes(value)
    ? (value as InsightNoticeCode)
    : null;
