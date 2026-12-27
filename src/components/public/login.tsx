"use client";

import Link from "next/link";
import { createContext, useContext, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { messages } from "@/lib/messages";

const m = messages.public;

/**
 * The way into the portals from the public website (Phase 95). The public layout works out where a signed-in visitor
 * belongs and hands over ONLY that path, so the public pages themselves still read nothing about the visitor
 * (ADR-0007). Every link is a path on the same host, so it can never lead to another institute.
 */
const PortalHome = createContext<string | null>(null);

export function PortalHomeProvider({
  href,
  children,
}: {
  /** The visitor's own portal, or null when they still have to sign in. */
  href: string | null;
  children: ReactNode;
}) {
  return <PortalHome.Provider value={href}>{children}</PortalHome.Provider>;
}

function LoginLink({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  const portal = useContext(PortalHome);
  return (
    // No prefetch: the portal is private, and it is a new area with its own layout.
    <Link href={portal ?? "/sign-in"} prefetch={false} className={className}>
      {portal ? m.openPortal : children}
    </Link>
  );
}

/** In the header, on phones too. On a header in the main colour the button is white with letters in that colour. */
export function HeaderLogin({ light }: { light: boolean }) {
  return (
    <LoginLink
      className={
        light
          ? buttonClass("primary", "shrink-0 whitespace-nowrap")
          : "inline-flex min-h-11 shrink-0 items-center justify-center rounded-control bg-surface px-4 text-base font-medium whitespace-nowrap text-brand transition-colors hover:bg-brand-soft"
      }
    >
      <span>
        {m.login} / <span lang="hi">{m.loginHindi}</span>
      </span>
    </LoginLink>
  );
}

/** Beside "Admissions" at the top of the first page. */
export function HeroLogin({ className }: { className: string }) {
  return (
    <LoginLink
      className={cn(
        "inline-flex min-h-12 items-center justify-center border-2 border-current px-6 text-center font-semibold hover:underline",
        className,
      )}
    >
      {m.loginAll}
    </LoginLink>
  );
}

export function FooterLogin() {
  return (
    <LoginLink className="inline-flex min-h-11 items-center font-medium text-ink underline underline-offset-4">
      {m.login}
    </LoginLink>
  );
}
