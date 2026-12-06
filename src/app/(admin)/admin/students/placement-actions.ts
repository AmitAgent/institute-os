"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  placeEnrollmentInSection,
  removeEnrollmentPlacement,
} from "@/modules/academics-school";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { academicsFailureState } from "../academics/failure";

/**
 * Placement actions (Phase 12B). Placing needs `enrollments.manage`; the service checks that and `academics.read`
 * again, and the person's branch. The class and year come from the chosen section, never from the form.
 */
const m = messages.enrollments;
const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : undefined;
};

export async function placeEnrollmentAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("enrollments.manage");
  let change;
  try {
    ({ change } = await placeEnrollmentInSection(getDb(), access, {
      enrollmentId: text(form, "enrollmentId") ?? "",
      sectionId: text(form, "sectionId") ?? "",
      reason: text(form, "reason"),
    }));
  } catch (error) {
    return academicsFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(
    change === "placed"
      ? m.placementPlaced
      : change === "moved"
        ? m.placementMoved
        : m.placementUnchanged,
  );
}

export async function removePlacementAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("enrollments.manage");
  let change;
  try {
    ({ change } = await removeEnrollmentPlacement(getDb(), access, {
      enrollmentId: text(form, "enrollmentId") ?? "",
      academicYearId: text(form, "academicYearId") ?? "",
      reason: text(form, "reason") ?? "",
    }));
  } catch (error) {
    return academicsFailureState(error, form);
  }
  revalidatePath("/admin", "layout");
  return successState(
    change === "removed" ? m.placementRemoved : m.placementNothing,
  );
}
