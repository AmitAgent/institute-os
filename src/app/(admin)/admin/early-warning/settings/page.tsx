import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { getThresholds } from "@/modules/students/early-warning";
import { saveThresholdsAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.earlyWarning;
const field =
  "min-h-11 rounded-control border border-line-strong px-2 bg-surface";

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
      <PageHeader
        back={{ href: "/admin/early-warning", label: m.title }}
        title={m.settingsTitle}
        description={m.settingsIntro}
      />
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
          className={buttonClass("secondary", "self-start")}
        >
          {m.save}
        </button>
      </form>
    </div>
  );
}
