import { Card } from "@/components/ui/card";
import { notFound } from "next/navigation";
import { PreferencesForm } from "@/components/parent/preferences-form";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { getMyNotificationPreferences } from "@/modules/parent-portal";
import { savePreferencesAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.parentPortal;

/** The parent's message preferences (Phase 21B). Stored only: nothing sends messages yet. */
export default async function PreferencesPage() {
  const access = await requirePermission("portal.parent.access");
  const current = await getMyNotificationPreferences(getDb(), access);
  if (!current) notFound();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.preferencesTitle} description={m.preferencesIntro} />
      {current.saved ? null : (
        <Alert variant="info">{m.preferencesDefault}</Alert>
      )}
      <Card>
        <PreferencesForm action={savePreferencesAction} current={current} />
      </Card>
    </div>
  );
}
