"use server";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import {
  EarlyWarningError,
  reviewFlag,
  saveThresholds,
  scanNow,
} from "@/modules/students/early-warning";

/** Early-warning actions (Phase 74). Every service checks the permission, the switch and the scope again. */
const value = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};
const failure = (error: unknown): string => {
  if (error instanceof EarlyWarningError) return error.message;
  if (error instanceof FeatureOffError) return messages.earlyWarning.off;
  if (error instanceof ZodError)
    return error.issues[0]?.message ?? "Check the form.";
  throw error;
};
const m = messages.earlyWarning;

export async function reviewFlagAction(form: FormData) {
  const access = await requirePermission("early_warning.review");
  const id = value(form, "flagId");
  let outcome: string;
  try {
    await reviewFlag(getDb(), access, id, {
      outcome: value(form, "outcome") as never,
      note: value(form, "note"),
    });
    outcome = m.saved;
  } catch (error) {
    outcome = failure(error);
  }
  redirect(
    `/admin/early-warning/${encodeURIComponent(id)}?outcome=${encodeURIComponent(outcome)}`,
  );
}

export async function scanNowAction() {
  const access = await requirePermission("early_warning.manage");
  let outcome: string;
  try {
    const r = await scanNow(getDb(), access);
    outcome = m.scanned
      .replace("{raised}", String(r.raised))
      .replace("{open}", String(r.stillOpen));
  } catch (error) {
    outcome = failure(error);
  }
  redirect(`/admin/early-warning?outcome=${encodeURIComponent(outcome)}`);
}

export async function saveThresholdsAction(form: FormData) {
  const access = await requirePermission("early_warning.manage");
  let outcome: string;
  try {
    await saveThresholds(getDb(), access, {
      attendanceDays: value(form, "attendanceDays") as never,
      attendanceBelowPercent: value(form, "attendanceBelowPercent") as never,
      minSessions: value(form, "minSessions") as never,
      consecutiveAbsences: value(form, "consecutiveAbsences") as never,
      marksDropPercent: value(form, "marksDropPercent") as never,
    });
    outcome = m.saved;
  } catch (error) {
    outcome = failure(error);
  }
  redirect(
    `/admin/early-warning/settings?outcome=${encodeURIComponent(outcome)}`,
  );
}
