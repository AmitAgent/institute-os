import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { formatDay } from "@/modules/finance/format";
import { addDays, type MaintenanceStatus } from "@/modules/maintenance";

const b = messages.maintenance.banner;

/**
 * Phase 57.1: the recharge reminder above every admin page. The owner sees it in the last 7 days and during grace;
 * other staff only during grace, so they can tell the owner before the admin site is blocked. While it is blocked only
 * people who teach or arrange cover see other pages, with a calm note: their classes go on, and the bill is not theirs (Phase 113).
 */
export function MaintenanceBanner({
  status,
  isOwner,
  coverOnly = false,
}: {
  status: MaintenanceStatus;
  isOwner: boolean;
  /** While blocked: this person arranges cover and does not teach. */
  coverOnly?: boolean;
}) {
  if (!status.validUntil) return null;
  const values = {
    date: formatDay(status.validUntil),
    days: String(status.daysLeft ?? ""),
    blocks: status.graceUntil ? formatDay(addDays(status.graceUntil, 1)) : "",
  };
  let text: string;
  let hindi: string | null = null;
  if (status.state === "ending_soon" && isOwner) {
    text = fill(b.endingSoonOwner, values);
    hindi = fill(b.endingSoonOwnerHi, values);
  } else if (status.state === "grace") {
    text = fill(isOwner ? b.graceOwner : b.graceStaff, values);
    hindi = isOwner ? fill(b.graceOwnerHi, values) : null;
  } else if (status.state === "blocked" && !isOwner) {
    text = coverOnly ? b.blockedCover : b.blockedTeacher;
    hindi = coverOnly ? b.blockedCoverHi : b.blockedTeacherHi;
  } else {
    return null;
  }
  return (
    <div className="mb-6">
      <Alert variant={status.state === "grace" ? "warning" : "info"}>
        <p>{text}</p>
        {hindi ? <p lang="hi">{hindi}</p> : null}
        {isOwner ? (
          <p className="mt-1">
            <Link className="font-medium underline" href="/admin/maintenance">
              {b.open}
            </Link>
          </p>
        ) : null}
      </Alert>
    </div>
  );
}
