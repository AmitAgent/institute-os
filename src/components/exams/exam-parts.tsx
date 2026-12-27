import { messages } from "@/lib/messages";
import type { Evaluation, GradeScaleView } from "@/modules/examinations";

const m = messages.exams;

export function Badge({
  children,
  tone = "slate",
}: {
  children: React.ReactNode;
  tone?: "slate" | "amber" | "green" | "indigo";
}) {
  const tones = {
    slate: "border-line-strong bg-sunken text-ink",
    amber: "border-warning-line bg-warning-soft text-warning",
    green: "border-success-line bg-success-soft text-success",
    indigo: "border-brand bg-brand-soft text-brand",
  };
  return (
    <span
      className={`inline-flex items-center rounded-badge border px-2 py-0.5 text-sm ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

export function DemoBadge() {
  return <Badge tone="amber">{m.demo}</Badge>;
}

export type SheetStatus = keyof typeof m.status;
const statusTone: Record<SheetStatus, "slate" | "amber" | "green" | "indigo"> =
  {
    draft: "slate",
    submitted: "amber",
    in_review: "indigo",
    published: "green",
  };
export function SheetStatusBadge({ status }: { status: SheetStatus }) {
  return <Badge tone={statusTone[status]}>{m.status[status]}</Badge>;
}

export function GradeScaleCard({ scale }: { scale: GradeScaleView }) {
  return (
    <div className="flex flex-col gap-2 rounded-control border border-line p-3 bg-surface">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{scale.name}</span>
        {scale.isDemo ? <DemoBadge /> : null}
        {scale.inUse ? <Badge>{m.inUse}</Badge> : null}
      </div>
      <p className="text-sm text-ink-muted">
        {m.passAt.replace("{percent}", String(Number(scale.passPercent)))}
      </p>
      <p className="text-sm">
        {scale.bands
          .map((b) => `${b.grade} ≥ ${Number(b.minPercent)}%`)
          .join(" · ")}
      </p>
      {scale.isDemo ? (
        <p className="text-sm text-warning">{m.demoHint}</p>
      ) : null}
    </div>
  );
}

export function resultText(e: Evaluation): {
  marks: string;
  percent: string;
  grade: string;
  result: string;
} {
  if (e.state === "not_entered")
    return { marks: m.notEntered, percent: "", grade: "", result: "" };
  if (e.state === "absent")
    return {
      marks: m.absent,
      percent: "",
      grade: m.absentShort,
      result: m.fail,
    };
  return {
    marks: e.marks,
    percent: `${e.percent}%`,
    grade: e.grade,
    result: e.passed ? m.pass : m.fail,
  };
}

export function ResultList({
  lines,
}: {
  lines: { enrollmentId: string; fullName: string; evaluation: Evaluation }[];
}) {
  return (
    <ul className="flex flex-col gap-2">
      {lines.map((line) => {
        const r = resultText(line.evaluation);
        return (
          <li
            key={line.enrollmentId}
            className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-control border border-line p-3 bg-surface"
          >
            <span className="text-wrap-name font-medium">{line.fullName}</span>
            <span className="flex flex-wrap gap-3 text-ink">
              <span>{r.marks}</span>
              {r.percent ? <span>{r.percent}</span> : null}
              {r.grade ? (
                <span>
                  {m.grade} {r.grade}
                </span>
              ) : null}
              {r.result ? <span>{r.result}</span> : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
