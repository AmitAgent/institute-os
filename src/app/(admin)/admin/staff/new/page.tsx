import Link from "next/link";
import { StaffForm } from "@/components/staff/staff-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  employmentStatusOptions,
  listStaffBranchOptions,
} from "@/modules/staff";
import { createStaffAction } from "../actions";

const m = messages.staff;

export default async function NewStaffPage() {
  const access = await requirePermission("staff.manage");
  const branches = await listStaffBranchOptions(getDb(), access);

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <Link
        href="/admin/staff"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToStaff}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.newStaffTitle}</h1>
        <p className="text-slate-700">{m.newStaffIntro}</p>
      </div>
      {branches.length === 0 ? (
        <Alert variant="info">{m.noBranches}</Alert>
      ) : (
        <StaffForm
          action={createStaffAction}
          branches={branches.map((b) => ({ value: b.id, label: b.name }))}
          statuses={employmentStatusOptions}
        />
      )}
    </div>
  );
}
