"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { impactNotice } from "@/modules/education/impact-notices";
import { requirePermission } from "@/modules/identity-access/context";
import { submitMyFeedback } from "@/modules/student-portal";

/** A student's anonymous answer to an impact pilot form (Phase 65). No comment box for students. */
export async function studentFeedbackAction(form: FormData) {
  const access = await requirePermission("portal.student.access");
  const raw = form.get("formId");
  const formId = typeof raw === "string" ? raw : "";
  const answers: number[] = [];
  for (let i = 0; i < 10 && form.has(`q${i}_shown`); i += 1)
    answers.push(Number(form.get(`q${i}`)) || 0);
  const back = `/student/feedback/${formId}`;
  try {
    await submitMyFeedback(getDb(), access, formId, answers);
  } catch (error) {
    redirect(`${back}?notice=${impactNotice(error)}`);
  }
  redirect(`${back}?saved=1`);
}
