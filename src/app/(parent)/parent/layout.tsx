import type { ReactNode } from "react";
import { AppShell } from "@/components/shared/app-shell";
import { requireSession } from "@/modules/identity-access/session";
import { requireTenant } from "@/modules/tenancy/current";

export default async function ParentLayout({
  children,
}: {
  children: ReactNode;
}) {
  await requireSession();
  const tenant = await requireTenant();
  return (
    <AppShell role="parent" tenant={tenant}>
      {children}
    </AppShell>
  );
}
