import { PageHeader } from "@/components/ui/page-header";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { loadInsightSettings } from "@/modules/education/insights";
import { asInsightNotice } from "@/modules/education/insights-notices";
import { requirePermission } from "@/modules/identity-access/context";
import { settingsAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.insights;

/** Minimum evidence and retention check delay (Phase 63). `insights.configure`. */
export default async function InsightSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; notice?: string }>;
}) {
  const access = await requirePermission("insights.configure");
  const [settings, query] = await Promise.all([
    loadInsightSettings(getDb(), access.tenantId),
    searchParams,
  ]);
  const notice = asInsightNotice(query.notice);
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/insights", label: m.back }}
        title={m.settingsTitle}
        description={m.settingsIntro}
      />
      {query.saved ? <Alert variant="success">{m.saved}</Alert> : null}
      {notice ? <Alert variant="warning">{m.notices[notice]}</Alert> : null}
      <form action={settingsAction} className="flex flex-col gap-3">
        <input type="hidden" name="back" value="/admin/insights/settings" />
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.minEvidence}</span>
          <input
            name="minEvidence"
            inputMode="numeric"
            defaultValue={settings.minEvidence}
            className="min-h-11 rounded-control border border-line-strong px-2 bg-surface"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.retentionDays}</span>
          <input
            name="retentionCheckDays"
            inputMode="numeric"
            defaultValue={settings.retentionCheckDays}
            className="min-h-11 rounded-control border border-line-strong px-2 bg-surface"
          />
        </label>
        <Button type="submit" className="self-start">
          {m.save}
        </Button>
      </form>
    </div>
  );
}
