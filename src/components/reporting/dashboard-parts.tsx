import Link from "next/link";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { messages } from "@/lib/messages";

const m = messages.dashboard;

/** Said once, in the page's header: are these numbers of now, or of a period that is over? */
export function LiveBadge({ live }: { live: boolean }) {
  return (
    <Badge tone={live ? "success" : "neutral"}>
      {live ? m.live : m.historical}
    </Badge>
  );
}

/** One metric card: heading, its period, the numbers, and a link to the records behind them. */
export function MetricCard({
  id,
  heading,
  period,
  link,
  children,
}: {
  id: string;
  heading: string;
  period: string;
  link: { href: string; label: string } | null;
  children: ReactNode;
}) {
  return (
    <Card id={`${id}-heading`} title={heading} description={period}>
      <dl className="flex flex-col divide-y divide-line">{children}</dl>
      {link ? (
        <Link
          href={link.href}
          className="mt-auto inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {link.label}
        </Link>
      ) : null}
    </Card>
  );
}

export function Metric({
  label,
  value,
  note,
}: {
  label: string;
  value: string | number;
  note?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="min-w-0">
        {label}
        {note ? (
          <span className="block text-xs text-ink-muted">{note}</span>
        ) : null}
      </dt>
      <dd
        className={cn(
          "num text-right font-semibold",
          // A number stays in one piece; a sentence ("No attendance …") may wrap.
          /\d/.test(String(value)) && "whitespace-nowrap",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

type Option = { id: string; name: string };

/** A plain GET form: works without JavaScript, and the URL can be shared. */
export function DashboardFilterForm({
  from,
  to,
  branchId,
  programId,
  branches,
  programs,
}: {
  from: string;
  to: string;
  branchId: string;
  programId: string;
  branches: Option[];
  programs: Option[];
}) {
  return (
    <form
      method="get"
      className="flex flex-wrap items-end gap-3 rounded-card border border-line bg-surface p-card shadow-card"
    >
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">{m.filterFrom}</span>
        <Input type="date" name="from" defaultValue={from} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">{m.filterTo}</span>
        <Input type="date" name="to" defaultValue={to} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">{m.filterBranch}</span>
        <Select name="branch" defaultValue={branchId}>
          <option value="">{m.allBranches}</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">{m.filterProgram}</span>
        <Select name="program" defaultValue={programId}>
          <option value="">{m.allPrograms}</option>
          {programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </label>
      <Button type="submit" variant="secondary">
        {m.apply}
      </Button>
    </form>
  );
}
