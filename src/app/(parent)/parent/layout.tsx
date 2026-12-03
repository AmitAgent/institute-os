import type { ReactNode } from "react";
import { AppShell } from "@/components/shared/app-shell";
import { requireTenant } from "@/modules/tenancy/current";

export default async function ParentLayout({
  children,
}: {
  children: ReactNode;
}) {
  const tenant = await requireTenant();
  return (
    <AppShell role="parent" tenant={tenant}>
      {children}
    </AppShell>
  );
}
