"use server";
import { revalidatePath } from "next/cache";
import type { PromotionState } from "@/components/academics/promotion-form";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  previewPromotion,
  promoteSection,
  type SchoolSectionView,
} from "@/modules/academics-school";
import { requirePermission } from "@/modules/identity-access/context";
import { academicsFailureState } from "../../../failure";

/**
 * Previews, then promotes, a section (ADR-0088). The service checks every permission, branch and rule again, and
 * the confirm step trusts nothing from the preview.
 */
const m = messages.academics.promotion;
const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};
const label = (s: SchoolSectionView) =>
  `${s.className} · ${s.name} (${s.academicYearName})`;

export async function promoteSectionAction(
  _previous: PromotionState,
  form: FormData,
): Promise<PromotionState> {
  const access = await requirePermission("enrollments.manage");
  const input = {
    sectionId: text(form, "sectionId"),
    targetSectionId: text(form, "targetSectionId"),
    enrollmentIds: form
      .getAll("enrollmentId")
      .filter((v): v is string => typeof v === "string"),
  };
  const chosen = {
    targetSectionId: input.targetSectionId,
    enrollmentIds: input.enrollmentIds,
  };
  const intent = text(form, "intent");
  if (intent === "back") return { step: "choose", chosen };
  try {
    if (intent === "confirm") {
      const result = await promoteSection(getDb(), access, input);
      revalidatePath("/admin", "layout");
      return {
        step: "done",
        message: m.done
          .replace("{promoted}", String(result.promoted))
          .replace("{already}", String(result.alreadyPlaced))
          .replace("{skipped}", String(result.skipped)),
      };
    }
    const preview = await previewPromotion(getDb(), access, input);
    const names = (list: { fullName: string }[]) => list.map((s) => s.fullName);
    return {
      step: "preview",
      chosen,
      from: label(preview.source),
      to: label(preview.target),
      promote: names(preview.promote),
      alreadyPlaced: names(preview.alreadyPlaced),
      unticked: names(preview.unticked),
      gone: preview.gone,
    };
  } catch (error) {
    const failure = academicsFailureState(error, form);
    const fields =
      failure.status === "error" ? Object.values(failure.fieldErrors) : [];
    return {
      step: "choose",
      chosen,
      error:
        fields[0] ?? (failure.status === "error" ? failure.message : m.retry),
    };
  }
}
