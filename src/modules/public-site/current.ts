import { cache } from "react";
import { getDb } from "@/lib/db";
import { requireTenant } from "@/modules/tenancy/current";
import {
  getPublicAnnouncements,
  getPublicPhotos,
  getPublicSite,
} from "./public-queries";
import type { PublicAnnouncement, PublicPhoto, PublicSite } from "./types";

/**
 * The public content for the institute that owns this request's host. Cached for the duration of one request
 * so a page and its layout share one read. The tenant comes from the server (ADR-0003), never from the browser.
 */
export const loadPublicSite = cache(async (): Promise<PublicSite> => {
  const tenant = await requireTenant();
  return getPublicSite(getDb(), tenant.id);
});

/** The institute's current website announcements (Phase 46), cached for one request. */
export const loadPublicAnnouncements = cache(
  async (): Promise<PublicAnnouncement[]> => {
    const tenant = await requireTenant();
    return getPublicAnnouncements(getDb(), tenant.id);
  },
);

/** The institute's website photos (Phase 82), cached for one request. */
export const loadPublicPhotos = cache(async (): Promise<PublicPhoto[]> => {
  const tenant = await requireTenant();
  return getPublicPhotos(getDb(), tenant.id);
});
