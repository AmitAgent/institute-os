"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { getAuth, requestInstitute } from "@/modules/identity-access/auth";
import { requirePermission } from "@/modules/identity-access/context";
import { createMailerForEnv } from "@/modules/identity-access/mailer";
import {
  createPortalAccounts,
  createPortalInviter,
} from "@/modules/identity-access/users";
import {
  createGuardianLogins,
  listGuardianAccess,
  recordMessageAgreement,
  sendGuardianInvites,
  type AccessList,
  type AccessQuery,
  type InvitesResult,
  type LoginsResult,
} from "@/modules/students/guardian-access";

/**
 * Logins, invitations and message permission for many verified guardians (Phase 112). Thin: the service checks every
 * permission again and reads names, emails and states itself; the browser only says which guardians were ticked.
 */
async function attempt<T>(what: string, work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    console.error(`[guardian-access] ${what} failed`, safeErrorSummary(error));
    return null;
  }
}
const text = (value: unknown) =>
  typeof value === "string" && value !== "" ? value : undefined;

export async function loadAccessAction(
  query: AccessQuery,
): Promise<AccessList | null> {
  const access = await requirePermission("guardians.onboard");
  const [status, group, added, search] = [
    text(query?.status),
    text(query?.group),
    text(query?.added),
    text(query?.search),
  ];
  return attempt("list", () =>
    listGuardianAccess(getDb(), access, {
      ...(status ? { status } : {}),
      ...(group ? { group } : {}),
      ...(added ? { added } : {}),
      ...(search ? { search } : {}),
      page: Number(query?.page),
    }),
  );
}

export async function makeLoginsAction(
  guardianIds: string[],
  areas: string[],
): Promise<LoginsResult | null> {
  const access = await requirePermission("guardians.onboard");
  const result = await attempt("logins", () =>
    createGuardianLogins(
      getDb(),
      access,
      createPortalAccounts(getAuth()),
      guardianIds,
      areas,
    ),
  );
  revalidatePath("/admin", "layout");
  return result;
}

export async function sendInvitesAction(
  guardianIds: string[],
): Promise<InvitesResult | null> {
  const access = await requirePermission("guardians.onboard");
  const result = await attempt("invites", async () => {
    const institute = await requestInstitute();
    // An institute without an address of its own has nowhere for the links to open.
    if (!institute) return { sent: 0, failed: 0, notConfigured: true };
    return sendGuardianInvites(
      getDb(),
      access,
      createPortalInviter(getAuth(), createMailerForEnv(getEnv()), institute),
      guardianIds,
    );
  });
  revalidatePath("/admin", "layout");
  return result;
}

export async function recordAgreementAction(
  guardianIds: string[],
  input: { agreed: boolean; how: string },
): Promise<{ guardians: number } | null> {
  const access = await requirePermission("guardians.onboard");
  const result = await attempt("message permission", () =>
    recordMessageAgreement(getDb(), access, guardianIds, input),
  );
  revalidatePath("/admin", "layout");
  return result;
}
