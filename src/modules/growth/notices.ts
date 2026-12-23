import { ZodError } from "zod";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import { SharingError } from "./sharing";
import { SupportInputError, SupportNotFoundError } from "./support";

/** Turns a Phase 66 error into a short code for the page; anything unexpected is rethrown. */
export const GROWTH_NOTICE_CODES = [
  "input",
  "missing",
  "limit",
  "off",
  "personal_data",
  "not_shareable",
  "already",
] as const;
export type GrowthNoticeCode = (typeof GROWTH_NOTICE_CODES)[number];

export function growthNotice(error: unknown): GrowthNoticeCode {
  if (error instanceof ZodError) return "input";
  if (error instanceof SupportInputError) return "limit";
  if (error instanceof SupportNotFoundError) return "missing";
  if (error instanceof FeatureOffError) return "off";
  if (error instanceof SharingError) {
    if (error.code === "personal_data") return "personal_data";
    if (error.code === "already") return "already";
    if (error.code === "not_found") return "missing";
    return "not_shareable";
  }
  throw error;
}

export const asGrowthNotice = (value: unknown): GrowthNoticeCode | null =>
  typeof value === "string" &&
  (GROWTH_NOTICE_CODES as readonly string[]).includes(value)
    ? (value as GrowthNoticeCode)
    : null;
