import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { PortalHomeProvider } from "@/components/public/login";
import { AppShell } from "@/components/shared/app-shell";
import { getRequestPortalHome } from "@/modules/identity-access/context";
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
    <PortalHomeProvider href={await getRequestPortalHome()}>
      <AppShell role="public" tenant={tenant}>
        {children}
      </AppShell>
    </PortalHomeProvider>
  );
}
