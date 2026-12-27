import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/** One number that matters, large. Put several inside a `StatGrid`, which is their list. */
export function StatTile({
  label,
  value,
  note,
  tone = "neutral",
}: {
  label: ReactNode;
  value: ReactNode;
  note?: ReactNode;
  tone?: "neutral" | "danger" | "success";
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-card border border-line bg-surface p-card shadow-card">
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd
        className={cn(
          "text-2xl font-semibold break-words",
          tone === "danger" && "text-danger",
          tone === "success" && "text-success",
        )}
      >
        {value}
      </dd>
      {note ? <dd className="text-xs text-ink-muted">{note}</dd> : null}
    </div>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return (
    <dl className="grid grid-cols-1 gap-3 min-[26rem]:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]">
      {children}
    </dl>
  );
}
