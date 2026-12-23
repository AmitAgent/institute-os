import { ZodError } from "zod";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import {
  InterventionInputError,
  InterventionNotFoundError,
  InterventionStateError,
} from "./interventions";

/**
 * Turns an interventions error into a short code for the page (Phase 64). Codes, not text, travel in the address;
 * anything unexpected is rethrown so it reaches the error log.
 */
export const INTERVENTION_NOTICE_CODES = [
  "missing",
  "state",
  "input",
  "off",
] as const;
export type InterventionNoticeCode = (typeof INTERVENTION_NOTICE_CODES)[number];

export function interventionNotice(error: unknown): InterventionNoticeCode {
  if (error instanceof InterventionNotFoundError) return "missing";
  if (error instanceof InterventionStateError) return "state";
  if (error instanceof InterventionInputError || error instanceof ZodError)
    return "input";
  if (error instanceof FeatureOffError) return "off";
  throw error;
}

export const asInterventionNotice = (
  value: unknown,
): InterventionNoticeCode | null =>
  typeof value === "string" &&
  (INTERVENTION_NOTICE_CODES as readonly string[]).includes(value)
    ? (value as InterventionNoticeCode)
    : null;
