import { SectionPlaceholder } from "@/components/shared/placeholders";
import { sectionsForRole } from "@/lib/navigation";

export const dynamicParams = false;

export function generateStaticParams() {
  return sectionsForRole("student").map((s) => ({ section: s.slug }));
}

export default async function Page({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  return <SectionPlaceholder role="student" slug={section} />;
}
