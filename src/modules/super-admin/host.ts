import "server-only";
import { headers } from "next/headers";
import { getEnv } from "@/lib/env";
import { isSuperAdminHost } from "@/modules/tenancy/host";

/** Is this request for the provider's own site (Phase 80, ADR-0092)? Decided by the Host header alone. */
export async function isSuperAdminRequest(): Promise<boolean> {
  return isSuperAdminHost(
    (await headers()).get("host"),
    getEnv().SUPER_ADMIN_HOST,
  );
}
