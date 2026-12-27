import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { messages } from "@/lib/messages";
import { appIconPath, appShortName, MANIFEST_PATH } from "@/modules/pwa";
import { brandCssVars } from "@/modules/tenancy";
import { readablePrimary } from "@/modules/tenancy/theme";
import { isSuperAdminRequest } from "@/modules/super-admin/host";
import { getCurrentTenantResult } from "@/modules/tenancy/current";
import "@fontsource-variable/inter";
import "@fontsource-variable/noto-sans";
import "@fontsource-variable/noto-sans-devanagari";
import "@fontsource-variable/noto-serif";
import "@fontsource-variable/noto-serif-devanagari";
import "./globals.css";

// The tenant is chosen per request from the Host header, so every page is rendered on demand.
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const result = await getCurrentTenantResult();
  if (!result.ok) {
    // Unknown host or outage: reveal nothing about any institute.
    return {
      title: {
        default: messages.appName,
        template: `%s | ${messages.appName}`,
      },
    };
  }
  const { name, branding } = result.config;
  return {
    title: {
      default: name,
      template: `%s | ${branding.shortName ?? name}`,
    },
    description: branding.tagline ?? name,
    // Phase 102 (ADR-0103): what a phone needs to put the institute's app on its home screen.
    manifest: MANIFEST_PATH,
    appleWebApp: { capable: true, title: appShortName(result.config) },
    icons: {
      icon: branding.logoPath ?? undefined,
      apple: appIconPath(result.config, "apple-180.png"),
    },
  };
}

export async function generateViewport(): Promise<Viewport> {
  const result = await getCurrentTenantResult();
  return result.ok
    ? { themeColor: readablePrimary(result.config.branding.primaryColor) }
    : {};
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const result = await getCurrentTenantResult();
  // Unknown host, suspended tenant or broken configuration: answer with a real HTTP 404 and no
  // tenant data. This check lives in the root layout because a notFound() thrown deeper runs after
  // the streamed response has started and would be sent with status 200.
  // A database outage is different: render the shell and let the page's error boundary say so.
  // The provider's own host (Phase 80) has no institute; only /super answers there.
  if (
    !result.ok &&
    result.reason !== "unavailable" &&
    !(await isSuperAdminRequest())
  )
    notFound();
  return (
    <html lang={result.ok ? result.config.settings.defaultLanguage : "en"}>
      <body
        data-theme={result.ok ? result.config.branding.theme : "modern"}
        style={result.ok ? brandCssVars(result.config.branding) : undefined}
      >
        {children}
      </body>
    </html>
  );
}
