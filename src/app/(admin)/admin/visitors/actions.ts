"use server";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import {
  addPickupPerson,
  GateError,
  markVisitorLeft,
  recordRefusedPickup,
  recordVisitor,
  releaseStudent,
  revokePickupPerson,
  saveVisitorRetention,
} from "@/modules/operations/gate";

/** Visitor and pickup actions (Phase 77). Every service checks the permission, switch and branch again. */
const value = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};
const failure = (error: unknown): string => {
  if (error instanceof GateError) return error.message;
  if (error instanceof FeatureOffError) return messages.visitors.off;
  if (error instanceof ZodError)
    return error.issues[0]?.message ?? "Check the form.";
  throw error;
};
const go = (path: string, outcome: string) =>
  redirect(`${path}?outcome=${encodeURIComponent(outcome)}`);

export async function recordVisitorAction(form: FormData) {
  const access = await requirePermission("visitors.record");
  let outcome: string = messages.visitors.saved;
  try {
    await recordVisitor(getDb(), access, {
      branchId: value(form, "branchId"),
      visitorName: value(form, "visitorName"),
      phone: value(form, "phone"),
      purpose: value(form, "purpose") as never,
      meetingWith: value(form, "meetingWith"),
      note: value(form, "note"),
      passNumber: value(form, "passNumber"),
    });
  } catch (error) {
    outcome = failure(error);
  }
  go("/admin/visitors", outcome);
}

export async function visitorLeftAction(form: FormData) {
  const access = await requirePermission("visitors.record");
  let outcome: string = messages.visitors.saved;
  try {
    await markVisitorLeft(getDb(), access, value(form, "entryId"));
  } catch (error) {
    outcome = failure(error);
  }
  go("/admin/visitors", outcome);
}

export async function retentionAction(form: FormData) {
  const access = await requirePermission("visitors.manage");
  let outcome: string = messages.visitors.saved;
  try {
    await saveVisitorRetention(getDb(), access, value(form, "days"));
  } catch (error) {
    outcome = failure(error);
  }
  go("/admin/visitors", outcome);
}

const studentPath = (form: FormData) =>
  `/admin/pickups/${encodeURIComponent(value(form, "studentId"))}`;

export async function releaseAction(form: FormData) {
  const access = await requirePermission("pickups.release");
  let outcome: string;
  try {
    const result = await releaseStudent(
      getDb(),
      access,
      value(form, "studentId"),
      {
        personId: value(form, "personId") || undefined,
        guardianId: value(form, "guardianId") || undefined,
      },
    );
    outcome =
      result.outcome === "released"
        ? messages.pickups.released
        : messages.pickups.refusedNow;
  } catch (error) {
    outcome = failure(error);
  }
  go(studentPath(form), outcome);
}

export async function refuseAction(form: FormData) {
  const access = await requirePermission("pickups.release");
  let outcome: string = messages.pickups.refusedSaved;
  try {
    await recordRefusedPickup(getDb(), access, value(form, "studentId"), {
      collectorName: value(form, "collectorName"),
      reason: value(form, "reason"),
    });
  } catch (error) {
    outcome = failure(error);
  }
  go(studentPath(form), outcome);
}

export async function addPersonAction(form: FormData) {
  const access = await requirePermission("pickups.manage");
  let outcome: string = messages.pickups.saved;
  try {
    await addPickupPerson(getDb(), access, value(form, "studentId"), {
      fullName: value(form, "fullName"),
      relationship: value(form, "relationship"),
      phone: value(form, "phone"),
      validUntil: value(form, "validUntil"),
    });
  } catch (error) {
    outcome = failure(error);
  }
  go(studentPath(form), outcome);
}

export async function revokePersonAction(form: FormData) {
  const access = await requirePermission("pickups.manage");
  let outcome: string = messages.pickups.saved;
  try {
    await revokePickupPerson(
      getDb(),
      access,
      value(form, "studentId"),
      value(form, "personId"),
    );
  } catch (error) {
    outcome = failure(error);
  }
  go(studentPath(form), outcome);
}
