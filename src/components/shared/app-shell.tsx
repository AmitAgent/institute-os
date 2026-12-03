import type { ReactNode } from "react";
import { DevRoleSwitch } from "@/components/shared/dev-role-switch";
import { NavLinks } from "@/components/shared/nav-links";
import { messages } from "@/lib/messages";
import { navForRole, type Role } from "@/lib/navigation";

export function AppShell({
  role,
  children,
}: {
  role: Role;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded-md focus:bg-white focus:px-3 focus:py-2"
      >
        {messages.skipToContent}
      </a>
      <header className="bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <p className="font-semibold">{messages.appName}</p>
          <p className="text-sm text-slate-700">{messages.experiences[role]}</p>
        </div>
        <NavLinks items={navForRole(role)} />
      </header>
      <DevRoleSwitch current={role} />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-6"
      >
        {children}
      </main>
    </div>
  );
}
