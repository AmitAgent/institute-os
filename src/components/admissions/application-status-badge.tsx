import type { ApplicationStatus } from "@/lib/db/schema/applications";
import { APPLICATION_STATUS_LABELS } from "@/modules/admissions/application-format";

const styles: Record<ApplicationStatus, string> = {
  in_progress: "border-indigo-700 bg-indigo-50 text-indigo-950",
  pending_approval: "border-amber-700 bg-amber-50 text-amber-950",
  approved: "border-green-700 bg-green-50 text-green-950",
  enrolled: "border-green-800 bg-green-100 text-green-950",
  rejected: "border-red-700 bg-red-50 text-red-950",
  withdrawn: "border-slate-500 bg-slate-100 text-slate-800",
};

/** The status as words, never as colour alone. */
export function ApplicationStatusBadge({
  status,
}: {
  status: ApplicationStatus;
}) {
  return (
    <span
      className={`inline-block rounded-full border px-2 py-0.5 text-xs font-medium ${styles[status]}`}
    >
      {APPLICATION_STATUS_LABELS[status]}
    </span>
  );
}
