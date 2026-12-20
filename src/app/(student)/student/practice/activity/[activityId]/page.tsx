import { notFound, redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { requirePermission } from "@/modules/identity-access/context";
import { myHandedInAttempts } from "@/modules/student-portal";

export const dynamic = "force-dynamic";

/** Opens the most recent handed-in try of an activity (Phase 62). */
export default async function LastAttemptPage({
  params,
}: {
  params: Promise<{ activityId: string }>;
}) {
  const access = await requirePermission("portal.student.access");
  const { activityId } = await params;
  const [latest] = await myHandedInAttempts(getDb(), access, activityId);
  if (!latest) notFound();
  redirect(`/student/practice/${latest.attemptId}`);
}
