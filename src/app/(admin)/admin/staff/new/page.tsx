import { PageHeader } from "@/components/ui/page-header";
import { StaffForm } from "@/components/staff/staff-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  employmentStatusOptions,
  listStaffBranchOptions,
  staffTypeOptions,
} from "@/modules/staff";
import { createStaffAction } from "../actions";

const m = messages.staff;

export default async function NewStaffPage() {
  const access = await requirePermission("staff.manage");
  const branches = await listStaffBranchOptions(getDb(), access);

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/staff", label: m.backToStaff }}
        title={m.newStaffTitle}
        description={m.newStaffIntro}
      />
      {branches.length === 0 ? (
        <Alert variant="info">{m.noBranches}</Alert>
      ) : (
        <StaffForm
          action={createStaffAction}
          branches={branches.map((b) => ({ value: b.id, label: b.name }))}
          statuses={employmentStatusOptions}
          types={staffTypeOptions}
        />
      )}
    </div>
  );
}
