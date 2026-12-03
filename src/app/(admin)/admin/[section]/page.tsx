import { notFound } from "next/navigation";
import { SectionPlaceholder } from "@/components/shared/placeholders";
import { sectionLabel } from "@/lib/navigation";
import { requirePermission } from "@/modules/identity-access/context";
import { ADMIN_SECTION_PERMISSIONS } from "@/modules/identity-access/permissions";

export default async function Page({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  await requirePermission("portal.admin.access");
  const { section } = await params;
  // Pages are rendered per request now (the tenant comes from the Host header), so unknown
  // sections are rejected here instead of through generateStaticParams/dynamicParams.
  const needed = ADMIN_SECTION_PERMISSIONS[section];
  if (!sectionLabel("admin", section) || !needed) notFound();
  // Each section needs its own permission on top of portal access (README §31.2).
  await requirePermission(needed);
  return <SectionPlaceholder role="admin" slug={section} />;
}
