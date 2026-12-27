import { cn } from "@/lib/cn";
import { cardClass } from "@/components/ui/card";
import type { ChildExamResult } from "@/modules/parent-portal/results";
import { messages } from "@/lib/messages";

const m = messages.parentPortal;

const day = (d: Date) =>
  new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(d);

/** One published examination result, for the parent and student portals (Phases 40 and 47). */
export function ExamResultCard({ r }: { r: ChildExamResult }) {
  return (
    <article className={cn(cardClass, "flex flex-col gap-3")}>
      <div className="flex flex-col gap-1">
        <h4 className="text-lg font-medium">{r.examName}</h4>
        <p className="text-sm text-ink-muted">
          {r.groupLabel} ·{" "}
          {m.resultsPublished.replace("{date}", day(r.publishedAt))}
        </p>
        {r.corrected ? (
          <p className="text-sm font-medium text-warning">
            {m.resultsCorrected.replace("{version}", String(r.version))}
          </p>
        ) : null}
      </div>
      <div className="overflow-x-auto">
        <table className="num w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line-strong bg-sunken">
              <th scope="col" className="px-2 py-2">
                {m.resultsSubject}
              </th>
              <th scope="col" className="px-2 py-2">
                {m.resultsMarks}
              </th>
              <th scope="col" className="px-2 py-2">
                {m.resultsMax}
              </th>
              <th scope="col" className="px-2 py-2">
                {m.resultsGrade}
              </th>
              <th scope="col" className="px-2 py-2">
                {m.resultsResult}
              </th>
            </tr>
          </thead>
          <tbody>
            {r.subjects.map((s) => (
              <tr
                key={s.subjectName}
                className="border-b border-line last:border-b-0 even:bg-canvas"
              >
                <th scope="row" className="px-2 py-2 font-normal">
                  {s.subjectName}
                </th>
                <td className="px-2 py-2">
                  {s.absent ? m.resultsAbsent : (s.marks ?? m.resultsNoMark)}
                </td>
                <td className="px-2 py-2">{Number(s.maxMarks)}</td>
                <td className="px-2 py-2">{s.grade ?? "—"}</td>
                <td className="px-2 py-2">
                  {s.passed === null
                    ? "—"
                    : s.passed
                      ? m.resultsPass
                      : m.resultsFail}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {r.complete ? (
        <p className="font-medium">
          {m.resultsTotal
            .replace("{obtained}", r.totalObtained ?? "")
            .replace("{max}", r.totalMax ?? "")
            .replace("{percent}", r.percent ?? "")}
          {r.grade
            ? ` · ${m.resultsOverallGrade.replace("{grade}", r.grade)}`
            : ""}
          {r.passed === null
            ? ""
            : ` · ${r.passed ? m.resultsPass : m.resultsFail}`}
        </p>
      ) : (
        <p className="text-sm text-ink-muted">{m.resultsIncomplete}</p>
      )}
      {r.rank !== null ? (
        <p className="text-sm">
          {m.resultsRank
            .replace("{rank}", String(r.rank))
            .replace("{size}", String(r.classSize))}
        </p>
      ) : null}
    </article>
  );
}
