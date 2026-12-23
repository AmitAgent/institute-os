import Link from "next/link";
import { notFound } from "next/navigation";
import { FamilyGrowth } from "@/components/growth/family-growth";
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
      <Link
        href={`/parent/children/${studentId}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {child.fullName}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">
          {m.childTitle.replace("{name}", child.fullName)}
        </h1>
        <p className="text-slate-700">{m.familyIntro}</p>
      </div>
      <FamilyGrowth views={views} />
    </div>
  );
}
