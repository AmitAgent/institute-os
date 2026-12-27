import type { EnquiryStatus } from "@/lib/db/schema/admissions";
import { STATUS_LABELS } from "@/modules/admissions/format";

const styles: Record<EnquiryStatus, string> = {
  new: "border-brand bg-brand-soft text-brand",
  contacted: "border-success-line bg-success-soft text-success",
  closed: "border-line-strong bg-sunken text-ink",
  spam: "border-warning-line bg-warning-soft text-warning",
};

/** The status as words, never as colour alone. */
export function EnquiryStatusBadge({ status }: { status: EnquiryStatus }) {
  return (
    <span
      className={`inline-block rounded-badge border px-2 py-0.5 text-xs font-medium ${styles[status]}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}
