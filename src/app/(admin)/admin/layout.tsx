import type { ReactNode } from "react";
import { AppShell } from "@/components/shared/app-shell";
import { requirePermission } from "@/modules/identity-access/context";
import {
  otherPortals,
  visibleNav,
} from "@/modules/identity-access/navigation-access";
import { requireTenant } from "@/modules/tenancy/current";

export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const access = await requirePermission("portal.admin.access");
  const tenant = await requireTenant();
  return (
    <AppShell
      role="admin"
      tenant={tenant}
      nav={visibleNav("admin", access)}
      portals={otherPortals("admin", access)}
    >
      {children}
    </AppShell>
  );
}
