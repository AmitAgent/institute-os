import { CircleUserRound, Search } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { StudentSearchForm } from "@/components/students/student-search-form";
import { cn } from "@/lib/cn";
import { messages } from "@/lib/messages";
import { quickNav, type NavItem, type Role, type Work } from "@/lib/navigation";
import type { TenantConfig } from "@/modules/tenancy";
import { InstituteMark } from "./institute-mark";
import { InstallApp } from "./install-app";
import { PopMenu } from "./pop-menu";
import { DesktopNav, PhoneNav } from "./portal-nav";
import { PortalSwitcher } from "./portal-switcher";

const m = messages.shell;

/**
 * The frame of the staff, parent and student screens (Phase 93, ADR-0102). The only place that asks which theme is on:
 * modern has a white bar and a sidebar, classic a bar in the institute's colour and tabs below it.
 */
export function PortalShell({
  role,
  tenant,
  nav,
  portals,
  assistant,
  person,
  search,
  work,
  children,
}: {
  role: Role;
  tenant: TenantConfig;
  nav: NavItem[];
  portals: { role: Role; href: string }[];
  assistant: ReactNode;
  person?: { name: string; email: string } | null;
  /** Shows the student search. The students page checks the permission again. */
  search?: boolean;
  /** Whose four entries a phone shows at the bottom. */
  work?: Work;
  children: ReactNode;
}) {
  const { branding } = tenant;
  const classic = branding.theme === "classic";
  const barButton = cn(
    "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-control text-sm font-medium",
    classic ? "hover:bg-brand-hover" : "hover:bg-sunken",
  );
  return (
    <>
      <header
        className={cn(
          "z-30 print:hidden",
          classic
            ? "on-brand border-b-4 border-accent bg-brand text-on-brand"
            : "sticky top-0 border-t-4 border-b border-t-brand border-b-line bg-surface",
        )}
      >
        <div
          className={cn(
            "flex h-[3.75rem] items-center gap-2 px-3 sm:gap-4 sm:px-4",
            classic && "mx-auto max-w-7xl",
          )}
        >
          <InstituteMark
            tenant={tenant}
            className="min-w-0 flex-1 lg:flex-none"
          />
          {search ? (
            <>
              <StudentSearchForm className="mx-auto hidden w-full max-w-md md:block">
                <label className="relative block">
                  <span className="sr-only">{m.search}</span>
                  <Search
                    aria-hidden
                    className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted"
                  />
                  <input
                    name="q"
                    type="search"
                    maxLength={100}
                    autoComplete="off"
                    placeholder={m.searchHint}
                    className="min-h-11 w-full rounded-control border border-line-strong bg-surface pr-3 pl-9 text-base text-ink placeholder:text-ink-muted"
                  />
                </label>
              </StudentSearchForm>
              <Link
                href="/admin/students"
                aria-label={m.search}
                className={cn(barButton, "md:hidden")}
              >
                <Search aria-hidden className="size-5" />
              </Link>
            </>
          ) : (
            <div className="hidden flex-1 lg:block" />
          )}
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            {assistant}
            <PopMenu
              label={person ? `${m.profile}: ${person.name}` : m.profile}
              className={cn(barButton, "sm:px-2")}
              summary={
                <>
                  <CircleUserRound aria-hidden className="size-6" />
                  {person ? (
                    <span className="hidden max-w-40 truncate xl:inline">
                      {person.name}
                    </span>
                  ) : null}
                </>
              }
            >
              <div className="absolute top-full right-0 z-30 mt-1 flex w-72 max-w-[calc(100vw-1.5rem)] flex-col gap-2 rounded-card border border-line bg-surface p-3 text-sm text-ink shadow-pop">
                <div className="px-2">
                  {person ? (
                    <>
                      <p className="text-wrap-name font-semibold">
                        {person.name}
                      </p>
                      <p className="text-wrap-name text-ink-muted">
                        {person.email}
                      </p>
                    </>
                  ) : null}
                  <p className="text-ink-muted">{messages.experiences[role]}</p>
                </div>
                <PortalSwitcher portals={portals} />
                <Link
                  href="/account/security"
                  className="inline-flex min-h-11 items-center rounded-control px-2 hover:bg-sunken"
                >
                  {messages.auth.security.title}
                </Link>
                <InstallApp language={tenant.settings.defaultLanguage} />
                <SignOutButton />
              </div>
            </PopMenu>
          </div>
        </div>
      </header>
      <div
        className={cn(
          "flex flex-1 pb-[calc(4rem+env(safe-area-inset-bottom))] lg:pb-0",
          classic && "flex-col",
        )}
      >
        <DesktopNav items={nav} theme={branding.theme} />
        <div className="flex min-w-0 flex-1 flex-col">
          <main
            id="main"
            tabIndex={-1}
            className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 outline-none lg:px-6"
          >
            {children}
          </main>
          <ShellFooter tenant={tenant} />
        </div>
      </div>
      <PhoneNav items={nav} quick={quickNav(nav, work)} />
    </>
  );
}

export function ShellFooter({
  tenant,
  showPlace = true,
  children,
}: {
  tenant: TenantConfig;
  showPlace?: boolean;
  /** Extra links, on the public website. */
  children?: ReactNode;
}) {
  const place = showPlace
    ? [tenant.settings.city, tenant.settings.state].filter(Boolean).join(", ")
    : "";
  return (
    <footer className="border-t border-line bg-sunken text-sm text-ink-muted print:hidden">
      <div className="mx-auto flex max-w-7xl flex-col gap-1 px-4 py-4 sm:flex-row sm:items-center sm:justify-between lg:px-6">
        <p>
          © {new Date().getFullYear()} {tenant.name}
          {place ? ` · ${place}` : ""}
        </p>
        {children}
        <p>{messages.footer.poweredBy}</p>
      </div>
    </footer>
  );
}
