import { ZodError } from "zod";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import {
  ImpactInputError,
  ImpactNotFoundError,
  ImpactStateError,
} from "./impact";

/** Turns an impact error into a short code for the page (Phase 65); anything unexpected is rethrown. */
export const IMPACT_NOTICE_CODES = [
  "missing",
  "state",
  "input",
  "off",
] as const;
export type ImpactNoticeCode = (typeof IMPACT_NOTICE_CODES)[number];

export function impactNotice(error: unknown): ImpactNoticeCode {
  if (error instanceof ImpactNotFoundError) return "missing";
  if (error instanceof ImpactStateError) return "state";
  if (error instanceof ImpactInputError || error instanceof ZodError)
    return "input";
  if (error instanceof FeatureOffError) return "off";
  throw error;
}

export const asImpactNotice = (value: unknown): ImpactNoticeCode | null =>
  typeof value === "string" &&
  (IMPACT_NOTICE_CODES as readonly string[]).includes(value)
    ? (value as ImpactNoticeCode)
    : null;
