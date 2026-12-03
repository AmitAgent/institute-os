import { notFound } from "next/navigation";
import { SectionPlaceholder } from "@/components/shared/placeholders";
import { sectionLabel } from "@/lib/navigation";
import { requirePermission } from "@/modules/identity-access/context";

export default async function Page({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  await requirePermission("portal.parent.access");
  const { section } = await params;
  // Pages are rendered per request now (the tenant comes from the Host header), so unknown
  // sections are rejected here instead of through generateStaticParams/dynamicParams.
  if (!sectionLabel("parent", section)) notFound();
  return <SectionPlaceholder role="parent" slug={section} />;
}
