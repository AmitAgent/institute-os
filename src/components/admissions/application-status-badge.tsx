import type { ApplicationStatus } from "@/lib/db/schema/applications";
import { APPLICATION_STATUS_LABELS } from "@/modules/admissions/application-format";

const styles: Record<ApplicationStatus, string> = {
  in_progress: "border-brand bg-brand-soft text-brand",
  pending_approval: "border-warning-line bg-warning-soft text-warning",
  approved: "border-success-line bg-success-soft text-success",
  enrolled: "border-success-line bg-success-soft text-success",
  rejected: "border-danger-line bg-danger-soft text-danger",
  withdrawn: "border-line-strong bg-sunken text-ink",
};

/** The status as words, never as colour alone. */
export function ApplicationStatusBadge({
  status,
}: {
  status: ApplicationStatus;
}) {
  return (
    <span
      className={`inline-block rounded-badge border px-2 py-0.5 text-xs font-medium ${styles[status]}`}
    >
      {APPLICATION_STATUS_LABELS[status]}
    </span>
  );
}
