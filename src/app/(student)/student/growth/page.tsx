import { FamilyGrowth } from "@/components/growth/family-growth";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { myGrowth } from "@/modules/student-portal";

export const dynamic = "force-dynamic";

const m = messages.growthProfile;

/** The signed-in student's own confirmed growth profiles (Phase 70). */
export default async function StudentGrowthPage() {
  const access = await requirePermission("portal.student.access");
  const views = await myGrowth(getDb(), access);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.familyTitle} description={m.familyIntro} />
      {views === null ? (
        <Alert variant="info">{m.off}</Alert>
      ) : (
        <FamilyGrowth views={views} />
      )}
    </div>
  );
}
