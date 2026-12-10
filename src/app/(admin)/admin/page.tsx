import Link from "next/link";
import { ExperienceHome } from "@/components/shared/placeholders";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { getOwnStaffProfileId } from "@/modules/staff";

export default async function AdminHome() {
  const access = await requirePermission("portal.admin.access");
  const ownProfileId = await getOwnStaffProfileId(getDb(), access);
  return (
    <div className="flex flex-col gap-6">
      <ExperienceHome title={messages.experiences.admin} role="admin" />
      {ownProfileId ? (
        <Link
          href={`/admin/staff/${ownProfileId}`}
          className="inline-flex min-h-11 items-center underline"
        >
          {messages.staff.myProfile}
        </Link>
      ) : null}
    </div>
  );
}
