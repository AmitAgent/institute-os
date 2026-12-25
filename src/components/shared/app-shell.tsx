import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { NavLinks } from "@/components/shared/nav-links";
import { PortalSwitcher } from "@/components/shared/portal-switcher";
import { messages } from "@/lib/messages";
import { navForRole, type NavItem, type Role } from "@/lib/navigation";
import type { TenantConfig } from "@/modules/tenancy";

export function AppShell({
  role,
  tenant,
  nav,
  portals = [],
  assistant = null,
  children,
}: {
  role: Role;
  tenant: TenantConfig;
  /** Links the signed-in person may open. Defaults to the full list for the experience. */
  nav?: NavItem[];
  /** Other portals the signed-in person may open (portal switcher). */
  portals?: { role: Role; href: string }[];
  /** “Ask Assistant” (Phase 52): shown in the header for people who may use it. */
  assistant?: ReactNode;
  children: ReactNode;
}) {
  const { branding, settings } = tenant;
  // On the public website the place name is a contact detail: show it only once the owner approved it.
  const showPlace = role !== "public" || settings.publicContactApproved;
  // The "modern" website has a white header (Phase 82). The staff and family screens keep the coloured one.
  const light = role === "public" && branding.websiteTemplate === "modern";
  const contactLine = showPlace
    ? [settings.city, settings.state].filter(Boolean).join(", ")
    : "";
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:text-slate-900"
      >
        {messages.skipToContent}
      </a>
      <header
        className={
          light
            ? "border-b-4 border-[var(--brand-primary)] bg-white text-slate-950"
            : "border-b-4 border-[var(--brand-accent)] bg-[var(--brand-primary)] text-[var(--brand-on-primary)]"
        }
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <Link href="/" className="flex min-h-11 items-center gap-3">
            {branding.logoPath ? (
              <Image
                src={branding.logoPath}
                alt=""
                width={48}
                height={48}
                unoptimized
                className="h-12 w-12 shrink-0 object-contain"
              />
            ) : null}
            <span className="flex flex-col leading-tight">
              {branding.brandName ? (
                <span className="text-sm font-medium">
                  {branding.brandName}
                </span>
              ) : null}
              <span className="font-semibold">{tenant.name}</span>
            </span>
          </Link>
          <div className="flex items-center gap-3">
            <p className="hidden text-sm sm:block">
              {messages.experiences[role]}
            </p>
            {assistant}
            {role !== "public" ? (
              <Link
                href="/account/security"
                className="inline-flex min-h-11 items-center text-sm underline"
              >
                {messages.auth.security.title}
              </Link>
            ) : null}
            {role !== "public" ? <SignOutButton /> : null}
          </div>
        </div>
        <NavLinks items={nav ?? navForRole(role)} />
      </header>
      <PortalSwitcher portals={portals} />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-6"
      >
        {children}
      </main>
      <footer className="border-t border-slate-200 bg-slate-50 text-sm text-slate-700">
        <div className="mx-auto flex max-w-6xl flex-col gap-1 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {new Date().getFullYear()} {tenant.name}
            {contactLine ? ` · ${contactLine}` : ""}
          </p>
          <p>{messages.footer.poweredBy}</p>
        </div>
      </footer>
    </div>
  );
}
