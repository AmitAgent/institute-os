"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import {
  cancelAdvance,
  giveAdvance,
  paySalary,
  saveSalaryDayRule,
  saveSalarySetup,
  voidSalary,
} from "@/modules/salary";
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

/** "changed" and "already" come back as an error that says nothing was paid; the page then shows the new amounts. */
export async function paySalaryAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("salary.manage");
  try {
    const { status } = await paySalary(getDb(), access, {
      staffId: text(form, "staffId"),
      month: text(form, "month"),
      seenPaise: text(form, "seenPaise"),
      method: text(form, "method") as "cash",
      reference: text(form, "reference"),
      paidOn: text(form, "paidOn"),
    });
    revalidatePath("/admin/salary", "layout");
    revalidatePath("/admin/fees", "layout");
    if (status === "paid")
      return successState(
        fill(m.run.paidNow, { name: text(form, "staffName") }),
      );
    return {
      status: "error",
      message: status === "already" ? m.run.already : m.run.changed,
      fieldErrors: {},
      values: {},
    };
  } catch (error) {
    return salaryFailureState(error, form);
  }
}

export async function voidSalaryAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("salary.manage");
  try {
    await voidSalary(getDb(), access, {
      salaryId: text(form, "salaryId"),
      reason: text(form, "reason"),
    });
    revalidatePath("/admin/salary", "layout");
    return successState(m.run.voidDone);
  } catch (error) {
    return salaryFailureState(error, form);
  }
}

export async function giveAdvanceAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("salary.manage");
  try {
    const { status } = await giveAdvance(getDb(), access, {
      staffId: text(form, "staffId"),
      idempotencyKey: text(form, "idempotencyKey"),
      amount: text(form, "amount"),
      instalment: text(form, "instalment"),
      firstMonth: text(form, "firstMonth"),
      method: text(form, "method") as "cash",
      reference: text(form, "reference"),
      paidOn: text(form, "paidOn"),
    });
    revalidatePath("/admin/salary", "layout");
    return successState(
      status === "given" ? m.advance.given : m.advance.already,
    );
  } catch (error) {
    return salaryFailureState(error, form);
  }
}

export async function cancelAdvanceAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("salary.manage");
  try {
    await cancelAdvance(getDb(), access, {
      advanceId: text(form, "advanceId"),
      reason: text(form, "reason"),
    });
    revalidatePath("/admin/salary", "layout");
    return successState(m.advance.cancelDone);
  } catch (error) {
    return salaryFailureState(error, form);
  }
}

export async function saveDayRuleAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("salary.manage");
  try {
    await saveSalaryDayRule(getDb(), access, text(form, "dayRule"));
    revalidatePath("/admin/salary", "layout");
    return successState(m.run.ruleSaved);
  } catch (error) {
    return salaryFailureState(error, form);
  }
}
