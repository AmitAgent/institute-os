import type { ReactNode } from "react";
import { FooterLogin, HeaderLogin } from "@/components/public/login";
import { NavLinks } from "@/components/shared/nav-links";
import { messages } from "@/lib/messages";
import {
  navForRole,
  type NavItem,
  type Role,
  type Work,
} from "@/lib/navigation";
import { cn } from "@/lib/cn";
import type { TenantConfig } from "@/modules/tenancy";
import { InstituteMark } from "./institute-mark";
import { PortalShell, ShellFooter } from "./portal-shell";

export function AppShell({
  role,
  tenant,
  nav = navForRole(role),
  portals = [],
  assistant = null,
  person,
  search,
  work,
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
  /** Who is signed in, for the profile menu. */
  person?: { name: string; email: string } | null;
  /** The student search in the bar, for people who may read students. */
  search?: boolean;
  /** Whose four entries a phone shows at the bottom. Office unless said. */
  work?: Work;
  children: ReactNode;
}) {
  const { branding, settings } = tenant;
  // The "modern" website has a white header (Phase 82).
  const light = branding.websiteTemplate === "modern";
  return (
    <div
      data-theme={branding.theme}
      className="flex min-h-screen flex-col bg-canvas text-ink"
    >
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-control focus:bg-surface focus:px-3 focus:py-2 focus:text-ink"
      >
        {messages.skipToContent}
      </a>
      {role === "public" ? (
        <>
          <header
            className={cn(
              "border-b-4",
              light
                ? "border-brand bg-surface text-ink"
                : "on-brand border-accent bg-brand text-on-brand",
            )}
          >
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
              <InstituteMark tenant={tenant} className="min-w-0" />
              <div className="flex shrink-0 items-center gap-4">
                <p className="hidden text-sm sm:block">
                  {messages.experiences[role]}
                </p>
                <HeaderLogin light={light} />
              </div>
            </div>
            <NavLinks items={nav} />
          </header>
          <main
            id="main"
            tabIndex={-1}
            className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 outline-none"
          >
            {children}
          </main>
          {/* On the public website the place name is a contact detail: shown only once the owner approved it. */}
          <ShellFooter
            tenant={tenant}
            showPlace={settings.publicContactApproved}
          >
            <FooterLogin />
          </ShellFooter>
        </>
      ) : (
        <PortalShell
          role={role}
          tenant={tenant}
          nav={nav}
          portals={portals}
          assistant={assistant}
          person={person}
          search={search}
          work={work}
        >
          {children}
        </PortalShell>
      )}
    </div>
  );
}
