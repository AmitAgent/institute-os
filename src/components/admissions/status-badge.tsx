import type { EnquiryStatus } from "@/lib/db/schema/admissions";
import { STATUS_LABELS } from "@/modules/admissions/format";

const styles: Record<EnquiryStatus, string> = {
  new: "border-indigo-700 bg-indigo-50 text-indigo-950",
  contacted: "border-green-700 bg-green-50 text-green-950",
  closed: "border-slate-500 bg-slate-100 text-slate-800",
  spam: "border-amber-700 bg-amber-50 text-amber-950",
};

/** The status as words, never as colour alone. */
export function EnquiryStatusBadge({ status }: { status: EnquiryStatus }) {
  return (
    <span
      className={`inline-block rounded-full border px-2 py-0.5 text-xs font-medium ${styles[status]}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}
