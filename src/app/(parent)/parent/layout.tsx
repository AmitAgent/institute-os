import type { ReactNode } from "react";
import { AppShell } from "@/components/shared/app-shell";
import { requirePermission } from "@/modules/identity-access/context";
import {
  otherPortals,
  visibleNav,
} from "@/modules/identity-access/navigation-access";
import { requireTenant } from "@/modules/tenancy/current";

export default async function ParentLayout({
  children,
}: {
  children: ReactNode;
}) {
  const access = await requirePermission("portal.parent.access");
  const tenant = await requireTenant();
  return (
    <AppShell
      role="parent"
      tenant={tenant}
      nav={visibleNav("parent", access)}
      portals={otherPortals("parent", access)}
    >
      {children}
    </AppShell>
  );
}
