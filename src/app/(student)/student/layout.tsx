import type { ReactNode } from "react";
import { AppShell } from "@/components/shared/app-shell";
import {
  getRequestPerson,
  requirePermission,
} from "@/modules/identity-access/context";
import {
  otherPortals,
  visibleNav,
} from "@/modules/identity-access/navigation-access";
import { requireTenant } from "@/modules/tenancy/current";

export default async function StudentLayout({
  children,
}: {
  children: ReactNode;
}) {
  const access = await requirePermission("portal.student.access");
  const tenant = await requireTenant();
  return (
    <AppShell
      role="student"
      tenant={tenant}
      nav={visibleNav("student", access)}
      portals={otherPortals("student", access)}
      person={await getRequestPerson()}
    >
      {children}
    </AppShell>
  );
}
