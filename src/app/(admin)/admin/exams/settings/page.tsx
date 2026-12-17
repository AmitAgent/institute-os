import Link from "next/link";
import { ResultSettingsForm } from "@/components/exams/result-forms";
import { getDb } from "@/lib/db";
import {
  COACHING_TEST_CATEGORIES,
  SCHOOL_EXAM_CATEGORIES,
} from "@/lib/db/schema/examinations";
import { messages } from "@/lib/messages";
import { getResultSettings } from "@/modules/examinations";
import { requirePermission } from "@/modules/identity-access/context";
import { listPrograms } from "@/modules/organisation";
import { saveResultSettingsAction } from "../result-actions";

export const dynamic = "force-dynamic";

const m = messages.results;

/** Result settings (Phase 40): ranks for parents, automatic parent messages on publish, and exceptions. */
export default async function ResultSettingsPage() {
  const access = await requirePermission("exams.configure_notifications");
  const db = getDb();
  const [settings, programs] = await Promise.all([
    getResultSettings(db, access.tenantId),
    listPrograms(db, access).catch(() => []),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/exams"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {messages.exams.title}
      </Link>
      <h1 className="text-2xl font-semibold">{m.settingsTitle}</h1>
      <p className="text-slate-700">{m.settingsIntro}</p>
      <ResultSettingsForm
        action={saveResultSettingsAction}
        initial={settings}
        programs={programs.map((p) => ({ value: p.id, label: p.name }))}
        categories={[
          ...SCHOOL_EXAM_CATEGORIES,
          ...COACHING_TEST_CATEGORIES,
        ].map((c) => ({ value: c, label: messages.exams.categories[c] }))}
      />
    </div>
  );
}
