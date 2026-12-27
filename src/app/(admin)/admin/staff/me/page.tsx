import { PageHeader } from "@/components/ui/page-header";
import { redirect } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { getOwnStaffProfileId } from "@/modules/staff";

const m = messages.staff;

/** "My staff profile": open the record linked to the signed-in person, if there is one. Needs no staff permission. */
export default async function MyStaffProfilePage() {
  const access = await requirePermission("portal.admin.access");
  const id = await getOwnStaffProfileId(getDb(), access);
  if (id) redirect(`/admin/staff/${id}`);
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <PageHeader title={m.myProfile} />
      <Alert variant="info">{m.myProfileNone}</Alert>
    </div>
  );
}
