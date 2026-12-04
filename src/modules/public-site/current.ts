import { cache } from "react";
import { getDb } from "@/lib/db";
import { requireTenant } from "@/modules/tenancy/current";
import { getPublicSite } from "./public-queries";
import type { PublicSite } from "./types";

/**
 * The public content for the institute that owns this request's host. Cached for the duration of one request
 * so a page and its layout share one read. The tenant comes from the server (ADR-0003), never from the browser.
 */
export const loadPublicSite = cache(async (): Promise<PublicSite> => {
  const tenant = await requireTenant();
  return getPublicSite(getDb(), tenant.id);
});
