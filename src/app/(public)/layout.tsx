import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shared/app-shell";
import { isSuperAdminRequest } from "@/modules/super-admin/host";
import { requireTenant } from "@/modules/tenancy/current";

export default async function PublicLayout({
  children,
}: {
  children: ReactNode;
}) {
  if (await isSuperAdminRequest()) redirect("/super");
  const tenant = await requireTenant();
  return (
    <AppShell role="public" tenant={tenant}>
      {children}
    </AppShell>
  );
}
