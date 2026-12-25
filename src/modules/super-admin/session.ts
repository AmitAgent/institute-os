import "server-only";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { clientIp } from "@/modules/identity-access/security-alerts";
import type { ProviderActor } from "./audit";
import { getProviderAuth } from "./auth";
import { isSuperAdminRequest } from "./host";

export const SUPER_SIGN_IN = "/super/sign-in";
export const SUPER_SECURITY = "/super/security";

/** On the provider's host: the provider's session, or null. On any other host: 404. */
export async function getProviderSession() {
  if (!(await isSuperAdminRequest())) notFound();
  return getProviderAuth().api.getSession({ headers: await headers() });
}

/**
 * Every super admin page and action starts with this (a test enforces it): the right host, a valid provider session, and
 * two-step sign-in switched on. An institute's session is a different cookie and table and never counts.
 */
export async function requireProvider(): Promise<ProviderActor> {
  const session = await getProviderSession();
  if (!session) redirect(SUPER_SIGN_IN);
  if (!session.user.twoFactorEnabled) redirect(SUPER_SECURITY);
  return {
    id: session.user.id,
    email: session.user.email,
    ip: clientIp(await headers()),
  };
}
