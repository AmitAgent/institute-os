"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { requirePermission } from "@/modules/identity-access/context";
import {
  listUnverifiedGuardians,
  verifyLinks,
  type VerifyQuery,
  type VerifyQueue,
} from "@/modules/students/verify-queue";

/**
 * The list is asked for with a POST, not through the page address: a parent's phone number typed in the search would
 * otherwise stay in the browser history of an office computer (Phase 109).
 */
const text = (value: unknown) =>
  typeof value === "string" && value !== "" ? value : undefined;

export async function loadUnverifiedAction(
  query: VerifyQuery,
): Promise<VerifyQueue | null> {
  const access = await requirePermission("guardians.verify");
  try {
    const [group, added, search] = [
      text(query?.group),
      text(query?.added),
      text(query?.search),
    ];
    return await listUnverifiedGuardians(getDb(), access, {
      ...(group ? { group } : {}),
      ...(added ? { added } : {}),
      ...(search ? { search } : {}),
      page: Number(query?.page),
    });
  } catch (error) {
    console.error("[verify-guardians] list failed", safeErrorSummary(error));
    return null;
  }
}

export async function verifyGuardiansAction(
  linkIds: string[],
  method: string,
): Promise<{ verified: number } | null> {
  const access = await requirePermission("guardians.verify");
  try {
    const result = await verifyLinks(getDb(), access, linkIds, method);
    revalidatePath("/admin", "layout");
    return result;
  } catch (error) {
    console.error("[verify-guardians] verify failed", safeErrorSummary(error));
    return null;
  }
}
