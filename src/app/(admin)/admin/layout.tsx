import type { ReactNode } from "react";
import { AppShell } from "@/components/shared/app-shell";
import { requireTenant } from "@/modules/tenancy/current";

export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const tenant = await requireTenant();
  return (
    <AppShell role="admin" tenant={tenant}>
      {children}
    </AppShell>
  );
}
