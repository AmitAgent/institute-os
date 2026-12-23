"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import type { ImpactMeasure } from "@/lib/db/schema/impact";
import {
  addPlanItem,
  closeFeedbackForm,
  closePlanItem,
  computeMeasurements,
  createEvaluation,
  createReport,
  enterMeasurement,
  finaliseReport,
  openFeedbackForm,
  planFromReport,
  startEvaluation,
  submitFeedback,
  updateEvaluation,
  updateReport,
} from "@/modules/education/impact";
import { impactNotice } from "@/modules/education/impact-notices";
import { requirePermission } from "@/modules/identity-access/context";

/**
 * Impact pilot actions (Phase 65, ADR-0070). Owner only (`impact.manage`), except answering the teacher form
 * (`impact.respond`). The services check the switch and the institute again.
 */
const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const all = (form: FormData, key: string) =>
  form.getAll(key).filter((v): v is string => typeof v === "string");

/** Radio groups q0, q1, … in order; a blank one is sent as 0 so the service refuses it. */
const scaleAnswers = (form: FormData): number[] => {
  const out: number[] = [];
  for (let i = 0; i < 10 && form.has(`q${i}_shown`); i += 1)
    out.push(Number(text(form, `q${i}`)) || 0);
  return out;
};

const pageOf = (form: FormData) => {
  const back = text(form, "back");
  return /^\/admin\/impact(\/[\w-]+)*(\?[\w=%&.:-]*)?$/.test(back)
    ? back
    : "/admin/impact";
};
const withParam = (url: string, param: string) =>
  `${url}${url.includes("?") ? "&" : "?"}${param}`;

async function run(form: FormData, work: () => Promise<unknown>) {
  const back = pageOf(form);
  try {
    await work();
  } catch (error) {
    redirect(withParam(back, `notice=${impactNotice(error)}`));
  }
  revalidatePath("/admin/impact");
  redirect(withParam(back, "saved=1"));
}

const evaluationInput = (form: FormData) => ({
  title: text(form, "title"),
  question: text(form, "question"),
  design: text(form, "design") as "before_after",
  groups: all(form, "groups"),
  comparison: all(form, "comparison"),
  measures: all(form, "measures") as ImpactMeasure[],
  baselineFrom: text(form, "baselineFrom"),
  baselineTo: text(form, "baselineTo"),
  followUpFrom: text(form, "followUpFrom"),
  followUpTo: text(form, "followUpTo"),
});

export async function createEvaluationAction(form: FormData) {
  const access = await requirePermission("impact.manage");
  let id = "";
  try {
    ({ id } = await createEvaluation(getDb(), access, evaluationInput(form)));
  } catch (error) {
    redirect(`/admin/impact/new?notice=${impactNotice(error)}`);
  }
  revalidatePath("/admin/impact");
  redirect(`/admin/impact/${id}?saved=1`);
}

export async function updateEvaluationAction(form: FormData) {
  const access = await requirePermission("impact.manage");
  await run(form, () =>
    updateEvaluation(getDb(), access, text(form, "id"), {
      ...evaluationInput(form),
      reason: text(form, "reason"),
    }),
  );
}

export async function startAction(form: FormData) {
  const access = await requirePermission("impact.manage");
  await run(form, () => startEvaluation(getDb(), access, text(form, "id")));
}

export async function computeAction(form: FormData) {
  const access = await requirePermission("impact.manage");
  await run(form, () =>
    computeMeasurements(
      getDb(),
      access,
      text(form, "id"),
      text(form, "phase") === "follow_up" ? "follow_up" : "baseline",
    ),
  );
}

export async function enterAction(form: FormData) {
  const access = await requirePermission("impact.manage");
  await run(form, () =>
    enterMeasurement(getDb(), access, text(form, "id"), {
      measure: text(form, "measure") as ImpactMeasure,
      phase: text(form, "phase") as "baseline",
      arm: text(form, "arm") as "pilot",
      value: text(form, "value"),
      sampleSize: text(form, "sampleSize"),
      source: text(form, "source"),
    }),
  );
}

export async function openFormAction(form: FormData) {
  const access = await requirePermission("impact.manage");
  await run(form, () =>
    openFeedbackForm(getDb(), access, text(form, "id"), {
      audience: text(form, "audience") as "teacher",
      phase: text(form, "phase") as "baseline",
    }),
  );
}

export async function closeFormAction(form: FormData) {
  const access = await requirePermission("impact.manage");
  await run(form, () =>
    closeFeedbackForm(getDb(), access, text(form, "formId")),
  );
}

export async function createReportAction(form: FormData) {
  const access = await requirePermission("impact.manage");
  let id = "";
  try {
    ({ id } = await createReport(getDb(), access, text(form, "id"), {
      improved: text(form, "improved"),
      notImproved: text(form, "notImproved"),
      uncertain: text(form, "uncertain"),
      limits: text(form, "limits"),
      uptimePercent: text(form, "uptimePercent"),
      supportRequests: text(form, "supportRequests"),
    }));
  } catch (error) {
    redirect(withParam(pageOf(form), `notice=${impactNotice(error)}`));
  }
  revalidatePath("/admin/impact");
  redirect(`/admin/impact/reports/${id}?saved=1`);
}

export async function updateReportAction(form: FormData) {
  const access = await requirePermission("impact.manage");
  await run(form, () =>
    updateReport(getDb(), access, text(form, "reportId"), {
      improved: text(form, "improved"),
      notImproved: text(form, "notImproved"),
      uncertain: text(form, "uncertain"),
      limits: text(form, "limits"),
    }),
  );
}

export async function finaliseAction(form: FormData) {
  const access = await requirePermission("impact.manage");
  await run(form, () =>
    finaliseReport(getDb(), access, text(form, "reportId")),
  );
}

export async function planFromReportAction(form: FormData) {
  const access = await requirePermission("impact.manage");
  await run(form, () =>
    planFromReport(getDb(), access, text(form, "reportId")),
  );
}

export async function addItemAction(form: FormData) {
  const access = await requirePermission("impact.manage");
  await run(form, () =>
    addPlanItem(getDb(), access, text(form, "reportId"), {
      title: text(form, "title"),
      ownerMembershipId: text(form, "ownerMembershipId"),
      dueOn: text(form, "dueOn"),
    }),
  );
}

export async function closeItemAction(form: FormData) {
  const access = await requirePermission("impact.manage");
  await run(form, () =>
    closePlanItem(getDb(), access, text(form, "itemId"), {
      status: text(form, "status") === "dropped" ? "dropped" : "done",
      note: text(form, "note"),
    }),
  );
}

export async function teacherFeedbackAction(form: FormData) {
  const access = await requirePermission("impact.respond");
  const formId = text(form, "formId");
  const back = `/admin/impact/feedback/${formId}`;
  try {
    await submitFeedback(getDb(), access, formId, "teacher", {
      answers: scaleAnswers(form),
      comment: text(form, "comment"),
    });
  } catch (error) {
    redirect(`${back}?notice=${impactNotice(error)}`);
  }
  redirect(`${back}?saved=1`);
}
