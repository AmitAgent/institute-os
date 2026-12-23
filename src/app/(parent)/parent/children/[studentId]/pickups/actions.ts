"use server";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  addMyPickupPerson,
  GateError,
  revokeMyPickupPerson,
} from "@/modules/parent-portal";

/** A guardian adds or revokes a person allowed to collect their own child (Phase 77). */
const value = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};
const failure = (error: unknown): string => {
  if (error instanceof GateError) return error.message;
  if (error instanceof ZodError)
    return error.issues[0]?.message ?? "Check the form.";
  if (error instanceof Error && error.name === "FeatureOffError")
    return messages.visitors.off;
  throw error;
};
const back = (form: FormData, outcome: string) =>
  redirect(
    `/parent/children/${encodeURIComponent(value(form, "studentId"))}/pickups?outcome=${encodeURIComponent(outcome)}`,
  );

export async function addMyPersonAction(form: FormData) {
  const access = await requirePermission("portal.parent.access");
  let outcome: string = messages.pickups.saved;
  try {
    await addMyPickupPerson(getDb(), access, value(form, "studentId"), {
      fullName: value(form, "fullName"),
      relationship: value(form, "relationship"),
      phone: value(form, "phone"),
      validUntil: value(form, "validUntil"),
    });
  } catch (error) {
    outcome = failure(error);
  }
  back(form, outcome);
}

export async function revokeMyPersonAction(form: FormData) {
  const access = await requirePermission("portal.parent.access");
  let outcome: string = messages.pickups.saved;
  try {
    await revokeMyPickupPerson(
      getDb(),
      access,
      value(form, "studentId"),
      value(form, "personId"),
    );
  } catch (error) {
    outcome = failure(error);
  }
  back(form, outcome);
}
