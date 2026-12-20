import { notFound, redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { requirePermission } from "@/modules/identity-access/context";
import { getMyChildHandedIn } from "@/modules/parent-portal";

export const dynamic = "force-dynamic";

/** Opens the most recent handed-in try of an activity for this child (Phase 62). */
export default async function LastChildAttemptPage({
  params,
}: {
  params: Promise<{ studentId: string; activityId: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { studentId, activityId } = await params;
  const [latest] = await getMyChildHandedIn(
    getDb(),
    access,
    studentId,
    activityId,
  );
  if (!latest) notFound();
  redirect(`/parent/children/${studentId}/practice/${latest.attemptId}`);
}
