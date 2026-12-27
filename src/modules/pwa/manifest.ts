import type { MetadataRoute } from "next";
import type { TenantConfig } from "@/modules/tenancy";
import { readablePrimary } from "@/modules/tenancy/theme";
import { APP_ICONS, appIconPath, type AppIconFile } from "./icon";

export const MANIFEST_PATH = "/app.webmanifest";
export const appShortName = (tenant: TenantConfig) =>
  tenant.branding.shortName ?? tenant.name;

/**
 * The institute's web app manifest (Phase 102, ADR-0103). Public, so it holds only what the website already shows.
 * The app opens on /sign-in, which sends a signed-in person on to their own portal.
 */
export function appManifest(tenant: TenantConfig): MetadataRoute.Manifest {
  const { settings, branding } = tenant;
  return {
    id: "/",
    name: tenant.name,
    short_name: appShortName(tenant),
    description: branding.tagline ?? tenant.name,
    lang: settings.defaultLanguage,
    start_url: "/sign-in",
    scope: "/",
    display: "standalone",
    theme_color: readablePrimary(branding.primaryColor),
    background_color: "#ffffff",
    icons: (Object.keys(APP_ICONS) as AppIconFile[]).flatMap((file) => {
      const { size, purpose } = APP_ICONS[file];
      return purpose === "apple"
        ? []
        : [
            {
              src: appIconPath(tenant, file),
              sizes: `${size}x${size}`,
              type: "image/png",
              purpose,
            },
          ];
    }),
  };
}
