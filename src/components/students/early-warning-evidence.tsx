import type { EarlyWarningEvidence } from "@/lib/db/schema/early-warning";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";

const m = messages.earlyWarning;

/** The evidence behind an early-warning flag, in words (Phase 74). Staff only. */
export function EarlyWarningEvidenceText({
  evidence,
}: {
  evidence: EarlyWarningEvidence;
}) {
  if (evidence.kind === "attendance_low")
    return <p>{fill(m.attendanceEvidence, { ...evidence })}</p>;
  if (evidence.kind === "consecutive_absences")
    return (
      <p>
        {fill(m.absencesEvidence, {
          dates: evidence.dates.join(", "),
          threshold: evidence.threshold,
        })}
      </p>
    );
  return (
    <p>
      {fill(m.marksEvidence, {
        exam: evidence.latest.exam,
        on: evidence.latest.on,
        percent: evidence.latest.percent,
        earlier: evidence.earlier
          .map((e) => `${e.exam} (${e.on}) ${e.percent}%`)
          .join("; "),
        drop: evidence.drop,
        threshold: evidence.threshold,
      })}
    </p>
  );
}
