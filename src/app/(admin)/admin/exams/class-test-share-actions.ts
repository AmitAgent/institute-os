"use server";
import { revalidatePath } from "next/cache";
import type { ClassTestShareState } from "@/components/exams/class-test-share-form";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  allowClassTestShareAgain,
  previewClassTestShare,
  shareClassTest,
  withdrawClassTestShare,
} from "@/modules/examinations";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { examFailureState } from "./failure";

/** Sharing class tests with parents (ADR-0089). The services check the switch, subject, group and branch again. */
const m = messages.classTestShare;
const text = (form: FormData, name: string) => formText(form, name) ?? "";
/** "all" is the whole class or batch; anything else is one student. */
const chosen = (who: string) => (who === "all" ? null : [who]);

export async function shareClassTestAction(
  _previous: ClassTestShareState,
  form: FormData,
): Promise<ClassTestShareState> {
  const access = await requirePermission("exams.enter");
  const sheetId = text(form, "sheetId");
  const who = text(form, "who");
  const intent = text(form, "intent");
  if (intent === "back") return { step: "choose", who };
  try {
    if (intent === "confirm") {
      const result = await shareClassTest(getDb(), access, {
        sheetId,
        enrollmentIds: chosen(who),
        fingerprint: text(form, "fingerprint"),
      });
      revalidatePath("/admin/exams", "layout");
      return {
        step: "done",
        message: m.done
          .replace("{shared}", String(result.shared))
          .replace("{already}", String(result.already))
          .replace("{leftOut}", String(result.leftOut))
          .replace("{queued}", String(result.queued)),
      };
    }
    const preview = await previewClassTestShare(getDb(), access, {
      sheetId,
      enrollmentIds: chosen(who),
    });
    return { step: "preview", who, preview };
  } catch (error) {
    const failed = examFailureState(error, form);
    return {
      step: "choose",
      who,
      error: failed.status === "error" ? failed.message : undefined,
    };
  }
}

export async function withdrawClassTestAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.publish");
  const who = text(form, "who");
  try {
    const result = await withdrawClassTestShare(getDb(), access, {
      sheetId: text(form, "sheetId"),
      enrollmentId: who === "all" ? null : who,
      reason: text(form, "reason"),
    });
    revalidatePath("/admin/exams", "layout");
    return successState(
      m.withdrawn
        .replace("{count}", String(result.withdrawn))
        .replace("{messages}", String(result.messagesCancelled)),
    );
  } catch (error) {
    return examFailureState(error, form);
  }
}

export async function allowClassTestAgainAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.publish");
  try {
    await allowClassTestShareAgain(getDb(), access, text(form, "sheetId"));
  } catch (error) {
    return examFailureState(error, form);
  }
  revalidatePath("/admin/exams", "layout");
  return successState(m.allowed);
}
