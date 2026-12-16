"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  approveAutopilotRun,
  disableAutopilot,
  enableAutopilot,
  retryAutopilotRun,
  saveAutopilotSettings,
  skipAutopilotWeek,
} from "@/modules/ai-carryon";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { carryonFailure } from "../action-state";

/** AutoPilot actions (Phase 38). Owner-only; the service checks every rule again. */
const a = messages.carryon.autopilot;
const PAGE = "/admin/carryon/autopilot";

async function run(
  form: FormData,
  work: () => Promise<string>,
): Promise<FormState> {
  let message: string;
  try {
    message = await work();
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(PAGE);
  return successState(message);
}

export async function saveAutopilotAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  return run(form, async () => {
    await saveAutopilotSettings(getDb(), access, {
      weekday: formText(form, "weekday") ?? "",
      publishTime: formText(form, "publishTime") ?? "",
      format: (formText(form, "format") ?? "") as "short",
      language: (formText(form, "language") ?? "") as "en",
      topicCategories: form.getAll("topicCategories").map(String) as [
        "science",
      ],
      audience: formText(form, "audience") ?? "",
      visibility: (formText(form, "visibility") ?? "") as "private",
      runBudgetUsd: formText(form, "runBudgetUsd") ?? "",
      monthBudgetUsd: formText(form, "monthBudgetUsd") ?? "",
      productionCapUsd: formText(form, "productionCapUsd") ?? "",
      pauseFrom: formText(form, "pauseFrom") ?? "",
      pauseUntil: formText(form, "pauseUntil") ?? "",
    });
    return a.saved;
  });
}

export async function enableAutopilotAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  return run(form, async () => {
    await enableAutopilot(getDb(), access, formText(form, "confirm") === "yes");
    return a.enabled;
  });
}

export async function disableAutopilotAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  return run(form, async () => {
    const { cancelled } = await disableAutopilot(getDb(), access);
    return a.disabled.replace("{count}", String(cancelled));
  });
}

export async function approveRunAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  return run(form, async () => {
    await approveAutopilotRun(getDb(), access, formText(form, "runId") ?? "");
    return a.approved;
  });
}

export async function skipRunAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  return run(form, async () => {
    await skipAutopilotWeek(getDb(), access, formText(form, "runId") ?? "");
    return a.skipped;
  });
}

export async function retryRunAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  return run(form, async () => {
    await retryAutopilotRun(getDb(), access, formText(form, "runId") ?? "");
    return a.retried;
  });
}
