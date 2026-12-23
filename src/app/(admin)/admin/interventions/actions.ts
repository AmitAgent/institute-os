"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import {
  cancelIntervention,
  completeIntervention,
  correctIntervention,
  createIntervention,
  recordFollowUp,
  saveHomeTip,
} from "@/modules/education/interventions";
import { interventionNotice } from "@/modules/education/interventions-notices";
import { requirePermission } from "@/modules/identity-access/context";

/**
 * Intervention actions (Phase 64, ADR-0069). The permission first; the services check the switch, the class or batch
 * and the person's scope again. The institute and the person come from the session, never the form.
 */
const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};

const pageOf = (form: FormData) => {
  const back = text(form, "back");
  // Only our own intervention pages: never an address from the form elsewhere.
  return /^\/admin\/interventions(\/[\w-]+)*(\?[\w=%&.:-]*)?$/.test(back)
    ? back
    : "/admin/interventions";
};
const withParam = (url: string, param: string) =>
  `${url}${url.includes("?") ? "&" : "?"}${param}`;

async function run(form: FormData, work: () => Promise<unknown>) {
  const back = pageOf(form);
  try {
    await work();
  } catch (error) {
    redirect(withParam(back, `notice=${interventionNotice(error)}`));
  }
  revalidatePath("/admin/interventions");
  redirect(withParam(back, "saved=1"));
}

export async function createAction(form: FormData) {
  const access = await requirePermission("interventions.manage");
  let id = "";
  try {
    ({ id } = await createIntervention(getDb(), access, {
      groupKey: text(form, "group"),
      conceptId: text(form, "conceptId"),
      action: text(form, "action") as "reteach",
      plan: text(form, "plan"),
      plannedOn: text(form, "plannedOn"),
      followUpOn: text(form, "followUpOn"),
      enrollmentIds: form
        .getAll("enrollmentId")
        .filter((v): v is string => typeof v === "string"),
      recommendationId: text(form, "recommendationId"),
    }));
  } catch (error) {
    redirect(withParam(pageOf(form), `notice=${interventionNotice(error)}`));
  }
  revalidatePath("/admin/interventions");
  redirect(`/admin/interventions/${id}?saved=1`);
}

export async function doneAction(form: FormData) {
  const access = await requirePermission("interventions.manage");
  await run(form, () =>
    completeIntervention(getDb(), access, text(form, "id"), {
      doneOn: text(form, "doneOn"),
      outcomeNote: text(form, "outcomeNote"),
      followUpOn: text(form, "followUpOn"),
    }),
  );
}

export async function correctAction(form: FormData) {
  const access = await requirePermission("interventions.manage");
  await run(form, () =>
    correctIntervention(getDb(), access, text(form, "id"), {
      action: text(form, "action") as "reteach",
      plan: text(form, "plan"),
      plannedOn: text(form, "plannedOn"),
      followUpOn: text(form, "followUpOn"),
      outcomeNote: text(form, "outcomeNote"),
      reason: text(form, "reason"),
    }),
  );
}

export async function cancelAction(form: FormData) {
  const access = await requirePermission("interventions.manage");
  await run(form, () =>
    cancelIntervention(getDb(), access, text(form, "id"), text(form, "reason")),
  );
}

export async function followUpAction(form: FormData) {
  const access = await requirePermission("interventions.manage");
  await run(form, () =>
    recordFollowUp(getDb(), access, text(form, "id"), {
      note: text(form, "note"),
    }),
  );
}

export async function tipsAction(form: FormData) {
  const access = await requirePermission("interventions.manage");
  await run(form, async () => {
    for (const language of ["en", "hi"] as const)
      await saveHomeTip(getDb(), access, {
        conceptId: text(form, "conceptId"),
        language,
        tip: text(form, `tip_${language}`),
      });
  });
}
