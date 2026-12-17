"use server";
import { revalidatePath } from "next/cache";
import { getStorage } from "@/integrations/storage";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  archiveReportCardTemplate,
  cardInstitute,
  createReportCardTemplate,
  generateReportCards,
  parseCardParam,
  saveReportCardRemark,
} from "@/modules/examinations/report-cards";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { requireTenant } from "@/modules/tenancy/current";
import { examFailureState } from "./failure";

/**
 * Report card actions (Phase 41). The permission first, then plain text from the form to the services, which check
 * branches, groups, published results and every id again.
 */
const m = messages.reportCards;
const text = (form: FormData, name: string) => formText(form, name) ?? "";
const done = (message: string) => {
  revalidatePath("/admin/exams/report-cards", "layout");
  return successState(message);
};
const notFound = (): FormState => ({
  status: "error",
  message: m.errors.not_found,
  fieldErrors: {},
  values: {},
});

export async function createTemplateAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.manage");
  try {
    await createReportCardTemplate(getDb(), access, {
      name: text(form, "name"),
      examinationIds: form.getAll("examinationId").map(String),
      remarksEnabled: form.get("remarksEnabled") === "on",
      attendanceFrom: text(form, "attendanceFrom"),
      attendanceTo: text(form, "attendanceTo"),
    });
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.save);
}

export async function archiveTemplateAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.manage");
  try {
    await archiveReportCardTemplate(getDb(), access, text(form, "templateId"));
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.archive);
}

export async function generateReportCardsAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.report_cards");
  const key = parseCardParam(text(form, "card"));
  if (!key) return notFound();
  try {
    const outcome = await generateReportCards(
      getDb(),
      getStorage(),
      access,
      {
        key,
        groupKey: text(form, "groupKey"),
        regenerate: text(form, "regenerate") === "yes",
      },
      cardInstitute(await requireTenant()),
    );
    return done(
      m.generated
        .replace("{generated}", String(outcome.generated))
        .replace("{unchanged}", String(outcome.unchanged))
        .replace("{notPublished}", String(outcome.notPublished)),
    );
  } catch (error) {
    return examFailureState(error, form);
  }
}

export async function saveRemarkAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("exams.read");
  const key = parseCardParam(text(form, "card"));
  if (!key) return notFound();
  try {
    await saveReportCardRemark(getDb(), access, {
      key,
      groupKey: text(form, "groupKey"),
      enrollmentId: text(form, "enrollmentId"),
      remark: text(form, "remark"),
    });
  } catch (error) {
    return examFailureState(error, form);
  }
  return done(m.saveRemark);
}
