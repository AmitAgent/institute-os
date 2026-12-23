"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import {
  cancelRetentionCheck,
  decideMisconception,
  decideRecommendation,
  proposeInsights,
  rateOpenAnswer,
  recordCheck,
  recordObservation,
  recordRetentionCheck,
  setInsightSettings,
  suggestRating,
  withdrawEvidence,
  writeMisconception,
  writeRecommendation,
} from "@/modules/education/insights";
import { insightNotice } from "@/modules/education/insights-notices";
import { requirePermission } from "@/modules/identity-access/context";

/**
 * Insight actions (Phase 63, ADR-0068). The permission first; the services check the switch, the class or batch and
 * the person's scope again. The institute and the person come from the session, never the form.
 */
const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

const pageOf = (form: FormData) => {
  const back = text(form, "back");
  // Only our own insight pages: never an address from the form elsewhere.
  return /^\/admin\/insights(\/[\w-]+)*(\?[\w=%&.:-]*)?$/.test(back)
    ? back
    : "/admin/insights";
};
const withParam = (url: string, param: string) =>
  `${url}${url.includes("?") ? "&" : "?"}${param}`;

async function run(
  form: FormData,
  work: () => Promise<unknown>,
  done = "saved=1",
) {
  const back = pageOf(form);
  try {
    await work();
  } catch (error) {
    redirect(withParam(back, `notice=${insightNotice(error)}`));
  }
  revalidatePath("/admin/insights");
  redirect(withParam(back, done));
}

export async function rateAction(form: FormData) {
  const access = await requirePermission("insights.record");
  await run(form, () =>
    rateOpenAnswer(getDb(), access, {
      groupKey: text(form, "group"),
      conceptId: text(form, "conceptId"),
      attemptId: text(form, "attemptId"),
      questionIndex: Number(text(form, "questionIndex")),
      result: text(form, "result") as "understood",
      note: text(form, "note"),
    }),
  );
}

export async function suggestAction(form: FormData) {
  const access = await requirePermission("insights.record");
  await run(form, () =>
    suggestRating(getDb(), access, {
      groupKey: text(form, "group"),
      conceptId: text(form, "conceptId"),
      attemptId: text(form, "attemptId"),
      questionIndex: Number(text(form, "questionIndex")),
    }),
  );
}

export async function proposeAction(form: FormData) {
  const access = await requirePermission("insights.record");
  const back = pageOf(form);
  let result;
  try {
    result = await proposeInsights(
      getDb(),
      access,
      text(form, "group"),
      text(form, "conceptId"),
    );
  } catch (error) {
    redirect(withParam(back, `notice=${insightNotice(error)}`));
  }
  revalidatePath("/admin/insights");
  redirect(
    withParam(back, `mistakes=${result.mistakes}&steps=${result.steps}`),
  );
}

export async function decideStepAction(form: FormData) {
  const access = await requirePermission("insights.record");
  await run(form, () =>
    decideRecommendation(getDb(), access, {
      groupKey: text(form, "group"),
      id: text(form, "id"),
      decision: text(form, "decision") as "accept",
      text: text(form, "text"),
    }),
  );
}

export async function writeStepAction(form: FormData) {
  const access = await requirePermission("insights.record");
  await run(form, () =>
    writeRecommendation(getDb(), access, {
      groupKey: text(form, "group"),
      conceptId: text(form, "conceptId"),
      enrollmentId: text(form, "enrollmentId"),
      action: text(form, "action") as "reteach",
      text: text(form, "text"),
    }),
  );
}

export async function decideMistakeAction(form: FormData) {
  const access = await requirePermission("insights.record");
  await run(form, () =>
    decideMisconception(getDb(), access, {
      groupKey: text(form, "group"),
      id: text(form, "id"),
      decision: text(form, "decision") as "confirm",
      pattern: text(form, "pattern"),
    }),
  );
}

export async function writeMistakeAction(form: FormData) {
  const access = await requirePermission("insights.record");
  await run(form, () =>
    writeMisconception(getDb(), access, {
      groupKey: text(form, "group"),
      conceptId: text(form, "conceptId"),
      pattern: text(form, "pattern"),
    }),
  );
}

export async function retentionAction(form: FormData) {
  const access = await requirePermission("insights.record");
  const results: { enrollmentId: string; result: "" }[] = [];
  for (const [name, value] of form.entries()) {
    const match = /^r:([0-9a-f-]{36})$/.exec(name);
    if (match && typeof value === "string")
      results.push({ enrollmentId: match[1]!, result: value as "" });
  }
  await run(form, () =>
    text(form, "cancel")
      ? cancelRetentionCheck(getDb(), access, {
          groupKey: text(form, "group"),
          checkId: text(form, "checkId"),
        })
      : recordRetentionCheck(getDb(), access, {
          groupKey: text(form, "group"),
          checkId: text(form, "checkId"),
          results,
        }),
  );
}

export async function recordAction(form: FormData) {
  const access = await requirePermission("insights.record");
  const kind = text(form, "kind");
  await run(form, () =>
    kind === "observation"
      ? recordObservation(getDb(), access, {
          groupKey: text(form, "group"),
          conceptId: text(form, "conceptId"),
          enrollmentId: text(form, "enrollmentId"),
          observedOn: text(form, "observedOn"),
          note: text(form, "note"),
          result: text(form, "result") as "",
        })
      : recordCheck(getDb(), access, {
          groupKey: text(form, "group"),
          conceptId: text(form, "conceptId"),
          enrollmentId: text(form, "enrollmentId"),
          kind: kind as "explanation_check",
          result: text(form, "result") as "understood",
          note: text(form, "note"),
        }),
  );
}

export async function withdrawAction(form: FormData) {
  const access = await requirePermission("insights.record");
  await run(form, () =>
    withdrawEvidence(getDb(), access, {
      groupKey: text(form, "group"),
      evidenceId: text(form, "evidenceId"),
      reason: text(form, "reason"),
    }),
  );
}

export async function settingsAction(form: FormData) {
  const access = await requirePermission("insights.configure");
  await run(form, () =>
    setInsightSettings(getDb(), access, {
      minEvidence: text(form, "minEvidence"),
      retentionCheckDays: text(form, "retentionCheckDays"),
    }),
  );
}
