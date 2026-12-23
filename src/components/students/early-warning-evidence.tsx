import type { EarlyWarningEvidence } from "@/lib/db/schema/early-warning";
import { messages } from "@/lib/messages";

const m = messages.earlyWarning;

const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce(
    (out, [k, v]) => out.replaceAll(`{${k}}`, String(v)),
    text,
  );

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
