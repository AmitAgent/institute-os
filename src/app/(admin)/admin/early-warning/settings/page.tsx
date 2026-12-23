import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { getThresholds } from "@/modules/students/early-warning";
import { saveThresholdsAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.earlyWarning;
const field = "min-h-11 rounded-md border border-slate-400 px-2";

const FIELDS = [
  ["attendanceDays", 7, 180],
  ["attendanceBelowPercent", 10, 100],
  ["minSessions", 1, 200],
  ["consecutiveAbsences", 2, 30],
  ["marksDropPercent", 5, 100],
] as const;

/** Early-warning thresholds (Phase 74). */
export default async function EarlyWarningSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ outcome?: string }>;
}) {
  const access = await requirePermission("early_warning.manage");
  const { outcome } = await searchParams;
  const t = await getThresholds(getDb(), access);
  if (!t) return <Alert variant="info">{m.off}</Alert>;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/early-warning"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.title}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.settingsTitle}</h1>
        <p className="text-slate-700">{m.settingsIntro}</p>
      </div>
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      <form action={saveThresholdsAction} className="flex flex-col gap-4">
        {FIELDS.map(([name, min, max]) => (
          <label key={name} className="flex flex-col gap-1">
            {m[name]}
            <input
              type="number"
              name={name}
              min={min}
              max={max}
              required
              defaultValue={t[name]}
              className={field}
            />
          </label>
        ))}
        <button
          type="submit"
          className="min-h-11 self-start rounded-md border border-slate-500 px-4 font-medium"
        >
          {m.save}
        </button>
      </form>
    </div>
  );
}
