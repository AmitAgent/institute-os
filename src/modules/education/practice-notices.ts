import { ZodError } from "zod";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import {
  PracticeNotFoundError,
  PracticeStateError,
  ResponseInputError,
} from "./practice";

/**
 * Turns a practice error into a short code for the page to show in plain words (Phase 62). Codes, not text, travel in
 * the address. Anything unexpected is rethrown so it reaches the error log instead of being hidden from a child.
 */
export const PRACTICE_NOTICE_CODES = [
  "missing",
  "handed",
  "blank",
  "busy",
  "answer",
  "off",
] as const;
export type PracticeNoticeCode = (typeof PRACTICE_NOTICE_CODES)[number];

export function practiceNotice(error: unknown): PracticeNoticeCode {
  if (error instanceof PracticeNotFoundError) return "missing";
  if (error instanceof PracticeStateError) return error.code;
  if (error instanceof ResponseInputError || error instanceof ZodError)
    return "answer";
  if (error instanceof FeatureOffError) return "off";
  throw error;
}

export const asNotice = (value: unknown): PracticeNoticeCode | null =>
  typeof value === "string" &&
  (PRACTICE_NOTICE_CODES as readonly string[]).includes(value)
    ? (value as PracticeNoticeCode)
    : null;
