"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import {
  cancelDistribution,
  previewDistribution,
  publishCorrectedResult,
  releaseResults,
  resendResultNotification,
  retryFailedDistribution,
  saveResultSettings,
  sendDistribution,
  withdrawResult,
} from "@/modules/examinations";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { examFailureState } from "./failure";

/**
 * Result publication and distribution actions (Phase 40). The permission first, then plain text from the form to the
 * services, which check branches, groups and every id again.
 */
const m = messages.results;
const text = (form: FormData, name: string) => formText(form, name) ?? "";
const done = (message: string) => {
  revalidatePath("/admin/exams", "layout");
  return successState(message);
};

export async function releaseResultsAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.publish");
  try {
    await releaseResults(
      getDb(),
      access,
      text(form, "examId"),
      text(form, "groupKey"),
    );
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.released);
}

export async function publishCorrectedAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.publish");
  try {
    await publishCorrectedResult(getDb(), access, {
      examinationId: text(form, "examId"),
      groupKey: text(form, "groupKey"),
      reason: text(form, "reason"),
    });
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.correctedPublished);
}

export async function withdrawResultAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.publish");
  try {
    await withdrawResult(getDb(), access, {
      publicationId: text(form, "publicationId"),
      reason: text(form, "reason"),
    });
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.withdrawn);
}

export async function previewDistributionAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.distribute");
  const examId = text(form, "examId");
  let batchId: string;
  try {
    ({ batchId } = await previewDistribution(getDb(), access, {
      examinationId: examId,
      groupKeys: form
        .getAll("groupKey")
        .filter((v): v is string => typeof v === "string"),
    }));
  } catch (error) {
    return examFailureState(error, form);
  }
  redirect(`/admin/exams/${examId}/distribution/${batchId}`);
}

export async function sendDistributionAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.distribute");
  let counts;
  try {
    counts = await sendDistribution(getDb(), access, text(form, "batchId"));
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(
    m.sent
      .replace("{queued}", String(counts.queued))
      .replace("{already}", String(counts.already))
      .replace("{skipped}", String(counts.skipped)),
  );
}

export async function cancelDistributionAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.distribute");
  let result;
  try {
    result = await cancelDistribution(getDb(), access, text(form, "batchId"));
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(fill(m.stopped, { count: result.cancelled }));
}

export async function retryFailedAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.resend");
  let counts;
  try {
    counts = await retryFailedDistribution(
      getDb(),
      access,
      text(form, "batchId"),
    );
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.retried.replace("{queued}", String(counts.queued)));
}

export async function resendResultAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.resend");
  try {
    await resendResultNotification(
      getDb(),
      access,
      text(form, "notificationId"),
    );
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.resent);
}

export async function saveResultSettingsAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.configure_notifications");
  const rules = [];
  for (let i = 0; i < 6; i += 1) {
    const auto = text(form, `ruleAuto${i}`);
    if (auto !== "on" && auto !== "off") continue;
    rules.push({
      programId: text(form, `ruleProgram${i}`) || null,
      category: text(form, `ruleCategory${i}`) || null,
      autoNotify: auto === "on",
    });
  }
  try {
    await saveResultSettings(getDb(), access, {
      showRanks: form.get("showRanks") === "on",
      autoNotify: form.get("autoNotify") === "on",
      rules,
    });
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.settingsSaved);
}
