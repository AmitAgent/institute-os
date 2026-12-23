"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { acknowledgeSecurityAlert } from "@/modules/identity-access/security-alerts";

/** The owner marks an alert as seen (Phase 56). */
export async function acknowledgeAction(form: FormData) {
  const access = await requirePermission("security.alerts");
  const id = form.get("alertId");
  await acknowledgeSecurityAlert(
    getDb(),
    access,
    typeof id === "string" ? id : "",
  );
  redirect(
    `/admin/security-alerts?outcome=${encodeURIComponent(messages.securityAlerts.saved)}`,
  );
}
