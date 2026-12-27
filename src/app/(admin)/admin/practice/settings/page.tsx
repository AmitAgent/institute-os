import { PageHeader } from "@/components/ui/page-header";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getPracticeSettings } from "@/modules/education/practice";
import { asNotice } from "@/modules/education/practice-notices";
import { requirePermission } from "@/modules/identity-access/context";
import { setRetentionAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.practice;

/** How long practice attempts are kept (Phase 62). `practice.configure`. */
export default async function PracticeSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; notice?: string }>;
}) {
  const access = await requirePermission("practice.configure");
  const [settings, query] = await Promise.all([
    getPracticeSettings(getDb(), access),
    searchParams,
  ]);
  const notice = asNotice(query.notice);
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/practice", label: m.adminTitle }}
        title={m.settingsTitle}
        description={m.settingsIntro}
      />
      {query.saved ? <Alert variant="success">{m.settingsSaved}</Alert> : null}
      {notice ? (
        <Alert variant="warning">
          {(m.notices as Record<string, string>)[notice]}
        </Alert>
      ) : null}
      <p>
        {settings.retentionMonths === null
          ? m.settingsNone
          : m.settingsCurrent.replace(
              "{months}",
              String(settings.retentionMonths),
            )}
      </p>
      <form action={setRetentionAction} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.settingsLabel}</span>
          <input
            name="months"
            inputMode="numeric"
            defaultValue={settings.retentionMonths ?? ""}
            className="min-h-11 rounded-control border border-line-strong px-2 bg-surface"
          />
        </label>
        <Button type="submit" className="self-start">
          {m.settingsSave}
        </Button>
      </form>
    </div>
  );
}
