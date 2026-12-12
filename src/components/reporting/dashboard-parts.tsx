import Link from "next/link";
import type { ReactNode } from "react";
import { messages } from "@/lib/messages";

const m = messages.dashboard;

/** One metric card: heading, its period, live or historical, the numbers, and a link to the records behind them. */
export function MetricCard({
  id,
  heading,
  period,
  live,
  link,
  children,
}: {
  id: string;
  heading: string;
  period: string;
  live: boolean;
  link: { href: string; label: string } | null;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="flex flex-col gap-3 rounded-md border border-slate-300 p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`${id}-heading`} className="text-lg font-semibold">
          {heading}
        </h2>
        <span
          className={`rounded px-2 py-0.5 text-xs font-medium ${live ? "bg-green-100 text-green-900" : "bg-slate-200 text-slate-900"}`}
        >
          {live ? m.live : m.historical}
        </span>
      </div>
      <p className="text-sm text-slate-700">{period}</p>
      <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2">{children}</dl>
      {link ? (
        <Link
          href={link.href}
          className="inline-flex min-h-11 items-center underline"
        >
          {link.label}
        </Link>
      ) : null}
    </section>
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
    <>
      <dt>
        {label}
        {note ? (
          <span className="block text-xs text-slate-600">{note}</span>
        ) : null}
      </dt>
      <dd className="text-right font-mono">{value}</dd>
    </>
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
  const field = "min-h-11 rounded-md border border-slate-400 px-3";
  return (
    <form
      method="get"
      className="flex flex-wrap items-end gap-4 rounded-md border border-slate-300 p-4"
    >
      <label className="flex flex-col gap-1">
        <span className="font-medium">{m.filterFrom}</span>
        <input type="date" name="from" defaultValue={from} className={field} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium">{m.filterTo}</span>
        <input type="date" name="to" defaultValue={to} className={field} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium">{m.filterBranch}</span>
        <select name="branch" defaultValue={branchId} className={field}>
          <option value="">{m.allBranches}</option>
          {branches.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium">{m.filterProgram}</span>
        <select name="program" defaultValue={programId} className={field}>
          <option value="">{m.allPrograms}</option>
          {programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <button
        type="submit"
        className="min-h-11 rounded-md bg-slate-900 px-4 font-medium text-white"
      >
        {m.apply}
      </button>
    </form>
  );
}
