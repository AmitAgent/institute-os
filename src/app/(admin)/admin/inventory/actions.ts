"use server";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { MoneyError } from "@/modules/finance/money";
import { requirePermission } from "@/modules/identity-access/context";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import {
  archiveItem,
  createItem,
  InventoryError,
  recordMovement,
  reportRepair,
  setReorderLevel,
  updateRepair,
} from "@/modules/operations/inventory";

/** Inventory and repair actions (Phase 76). Every service checks the permission, switch and branch again. */
const value = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};
const failure = (error: unknown): string => {
  if (error instanceof InventoryError || error instanceof MoneyError)
    return error.message;
  if (error instanceof FeatureOffError) return messages.inventory.off;
  if (error instanceof ZodError)
    return error.issues[0]?.message ?? "Check the form.";
  throw error;
};
const go = (path: string, outcome: string) =>
  redirect(`${path}?outcome=${encodeURIComponent(outcome)}`);

export async function createItemAction(form: FormData) {
  const access = await requirePermission("inventory.manage");
  let target = "/admin/inventory";
  let outcome: string = messages.inventory.saved;
  try {
    const { id } = await createItem(getDb(), access, {
      branchId: value(form, "branchId"),
      name: value(form, "name"),
      category: value(form, "category"),
      unit: value(form, "unit") || "pieces",
      reorderLevel: value(form, "reorderLevel") || "0",
    });
    target = `/admin/inventory/${id}`;
  } catch (error) {
    outcome = failure(error);
  }
  go(target, outcome);
}

export async function recordMovementAction(form: FormData) {
  const access = await requirePermission("inventory.manage");
  const id = value(form, "itemId");
  let outcome: string;
  try {
    const { quantity } = await recordMovement(getDb(), access, id, {
      kind: value(form, "kind") as never,
      quantity: value(form, "quantity") as never,
      issuedTo: value(form, "issuedTo"),
      reason: value(form, "reason"),
    });
    outcome = messages.inventory.nowInStock.replace(
      "{quantity}",
      String(quantity),
    );
  } catch (error) {
    outcome = failure(error);
  }
  go(`/admin/inventory/${encodeURIComponent(id)}`, outcome);
}

export async function reorderLevelAction(form: FormData) {
  const access = await requirePermission("inventory.manage");
  const id = value(form, "itemId");
  let outcome: string = messages.inventory.saved;
  try {
    await setReorderLevel(getDb(), access, id, value(form, "reorderLevel"));
  } catch (error) {
    outcome = failure(error);
  }
  go(`/admin/inventory/${encodeURIComponent(id)}`, outcome);
}

export async function archiveItemAction(form: FormData) {
  const access = await requirePermission("inventory.manage");
  let outcome: string = messages.inventory.saved;
  try {
    await archiveItem(getDb(), access, value(form, "itemId"));
  } catch (error) {
    outcome = failure(error);
  }
  go("/admin/inventory", outcome);
}

export async function reportRepairAction(form: FormData) {
  const access = await requirePermission("repairs.report");
  let target = "/admin/repairs";
  let outcome: string = messages.repairs.saved;
  try {
    const { id } = await reportRepair(getDb(), access, {
      branchId: value(form, "branchId"),
      location: value(form, "location"),
      itemId: value(form, "itemId"),
      description: value(form, "description"),
      urgency: (value(form, "urgency") || "normal") as never,
    });
    target = `/admin/repairs/${id}`;
  } catch (error) {
    outcome = failure(error);
  }
  go(target, outcome);
}

export async function updateRepairAction(form: FormData) {
  const access = await requirePermission("repairs.manage");
  const id = value(form, "requestId");
  let outcome: string = messages.repairs.saved;
  try {
    await updateRepair(getDb(), access, id, {
      status: value(form, "status") as never,
      assignedTo: value(form, "assignedTo"),
      note: value(form, "note"),
      cost: value(form, "cost"),
    });
  } catch (error) {
    outcome = failure(error);
  }
  go(`/admin/repairs/${encodeURIComponent(id)}`, outcome);
}
