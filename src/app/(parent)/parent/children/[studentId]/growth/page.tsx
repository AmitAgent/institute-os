import { notFound } from "next/navigation";
import { FamilyGrowth } from "@/components/growth/family-growth";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { listMyChildren, myChildGrowth } from "@/modules/parent-portal";

export const dynamic = "force-dynamic";

const m = messages.growthProfile;

/** One child's confirmed growth profiles for a linked guardian whose link allows results (Phase 70). */
export default async function ChildGrowthPage({
  params,
}: {
  params: Promise<{ studentId: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { studentId } = await params;
  const [views, children] = await Promise.all([
    myChildGrowth(getDb(), access, studentId),
    listMyChildren(getDb(), access),
  ]);
  const child = children.find((c) => c.studentId === studentId);
  if (!views || !child) notFound();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: `/parent/children/${studentId}`, label: child.fullName }}
        title={m.childTitle.replace("{name}", child.fullName)}
        description={m.familyIntro}
      />
      <FamilyGrowth views={views} />
    </div>
  );
}
