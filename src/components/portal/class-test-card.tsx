import { cn } from "@/lib/cn";
import { cardClass } from "@/components/ui/card";
import { messages } from "@/lib/messages";
import type { ChildClassTest } from "@/modules/parent-portal/class-tests";

const m = messages.classTestShare;
const p = messages.parentPortal;

const day = (d: Date) =>
  new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(d);

/** One subject's class-test mark a teacher shared (ADR-0089). Nothing about the class: no rank, size or average. */
export function ClassTestCard({ t }: { t: ChildClassTest }) {
  return (
    <article className={cn(cardClass, "flex flex-col gap-1")}>
      <p className="text-sm font-medium text-ink-muted">{m.parentLabel}</p>
      <h4 className="text-wrap-name text-lg font-medium">
        {t.examName} · {t.subjectName}
      </h4>
      <p className="text-lg">
        {t.absent ? p.resultsAbsent : `${t.marks} / ${t.maxMarks}`}
        {t.grade && !t.absent
          ? ` · ${p.resultsOverallGrade.replace("{grade}", t.grade)}`
          : ""}
      </p>
      {t.corrected ? (
        <p className="text-sm font-medium text-warning">
          {m.parentCorrected.replace("{date}", day(t.sharedAt))}
        </p>
      ) : (
        <p className="text-sm text-ink-muted">
          {m.parentShared.replace("{date}", day(t.sharedAt))}
        </p>
      )}
      <p className="text-sm text-ink-muted">{m.parentNote}</p>
    </article>
  );
}
