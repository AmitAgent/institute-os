import { messages } from "@/lib/messages";
import type { GradeScaleView } from "@/modules/examinations";

const m = messages.exams;

export function Badge({
  children,
  tone = "slate",
}: {
  children: React.ReactNode;
  tone?: "slate" | "amber" | "green" | "indigo";
}) {
  const tones = {
    slate: "border-slate-400 bg-slate-50 text-slate-900",
    amber: "border-amber-600 bg-amber-50 text-amber-950",
    green: "border-green-700 bg-green-50 text-green-950",
    indigo: "border-indigo-700 bg-indigo-50 text-indigo-950",
  };
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 text-sm ${tones[tone]}`}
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
    <div className="flex flex-col gap-2 rounded-md border border-slate-300 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{scale.name}</span>
        {scale.isDemo ? <DemoBadge /> : null}
        {scale.inUse ? <Badge>{m.inUse}</Badge> : null}
      </div>
      <p className="text-sm text-slate-700">
        {m.passAt.replace("{percent}", String(Number(scale.passPercent)))}
      </p>
      <p className="text-sm">
        {scale.bands
          .map((b) => `${b.grade} ≥ ${Number(b.minPercent)}%`)
          .join(" · ")}
      </p>
      {scale.isDemo ? (
        <p className="text-sm text-amber-900">{m.demoHint}</p>
      ) : null}
    </div>
  );
}
