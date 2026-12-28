"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { saveSalarySetup } from "@/modules/salary";
import { formText } from "@/modules/students/form-data";
import { salaryFailureState } from "./failure";

/** Salary actions (ADR-0109): the permission, then plain text to the services, which check everything again. */
const m = messages.salary;
const text = (form: FormData, name: string) => formText(form, name) ?? "";

export async function saveSalaryAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("salary.manage");
  const kinds = form.getAll("itemKind").map(String);
  const names = form.getAll("itemName").map(String);
  const amounts = form.getAll("itemAmount").map(String);
  try {
    const { status } = await saveSalarySetup(getDb(), access, {
      staffId: text(form, "staffId"),
      from: text(form, "from"),
      monthly: text(form, "monthly"),
      payDay: text(form, "payDay"),
      items: kinds.map((kind, i) => ({
        kind: kind as "allowance",
        name: names[i] ?? "",
        amount: amounts[i] ?? "",
      })),
    });
    revalidatePath("/admin/salary", "layout");
    return successState(status === "same" ? m.same : m.saved);
  } catch (error) {
    return salaryFailureState(error, form);
  }
}
