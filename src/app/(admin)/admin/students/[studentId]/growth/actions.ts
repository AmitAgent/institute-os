"use server";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { getDb } from "@/lib/db";
import {
  confirmSnapshot,
  GrowthError,
  saveSnapshot,
  startSnapshot,
} from "@/modules/growth-profile";
import { requirePermission } from "@/modules/identity-access/context";

/** Growth snapshot actions (Phase 70). The services check the student, the teacher's groups and the evidence again. */
const value = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};
const failure = (error: unknown) => {
  if (error instanceof GrowthError) return error.message;
  if (error instanceof ZodError)
    return error.issues[0]?.message ?? "Check the form.";
  throw error;
};
const back = (studentId: string, snapshotId: string | null, outcome: string) =>
  `/admin/students/${encodeURIComponent(studentId)}/growth${snapshotId ? `/${encodeURIComponent(snapshotId)}` : ""}?outcome=${encodeURIComponent(outcome)}`;

export async function startSnapshotAction(form: FormData): Promise<void> {
  const access = await requirePermission("growth.record");
  const studentId = value(form, "studentId");
  let target: string;
  try {
    const { id } = await startSnapshot(getDb(), access, {
      studentId,
      rubricId: value(form, "rubricId"),
      periodStart: value(form, "periodStart"),
      periodEnd: value(form, "periodEnd"),
    });
    target = back(studentId, id, "started");
  } catch (error) {
    target = back(studentId, null, failure(error));
  }
  redirect(target);
}

export async function saveSnapshotAction(form: FormData): Promise<void> {
  const access = await requirePermission("growth.record");
  const studentId = value(form, "studentId");
  const snapshotId = value(form, "snapshotId");
  const entries = form
    .getAll("dimension")
    .filter((d): d is string => typeof d === "string")
    .map((dimensionId) => ({
      dimensionId,
      note: value(form, `note:${dimensionId}`),
      level: value(form, `level:${dimensionId}`) || null,
      evidence: form
        .getAll(`ev:${dimensionId}`)
        .filter((e): e is string => typeof e === "string")
        .map((e) => {
          const [kind, id] = e.split(":");
          return { kind: kind as "observation", id: id ?? "" };
        }),
    }));
  let outcome = "saved";
  try {
    await saveSnapshot(getDb(), access, {
      snapshotId,
      summary: value(form, "summary"),
      entries,
      reason: value(form, "reason"),
    });
  } catch (error) {
    outcome = failure(error);
  }
  redirect(back(studentId, snapshotId, outcome));
}

export async function confirmSnapshotAction(form: FormData): Promise<void> {
  const access = await requirePermission("growth.record");
  const studentId = value(form, "studentId");
  const snapshotId = value(form, "snapshotId");
  let outcome = "confirmed";
  try {
    await confirmSnapshot(getDb(), access, snapshotId);
  } catch (error) {
    outcome = failure(error);
  }
  redirect(back(studentId, snapshotId, outcome));
}
