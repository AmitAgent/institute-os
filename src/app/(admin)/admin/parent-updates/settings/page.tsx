import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { PARENT_UPDATE_LANGUAGES } from "@/lib/db/schema/parent-updates";
import { messages } from "@/lib/messages";
import { getTypeSettings } from "@/modules/education/parent-updates";
import { requirePermission } from "@/modules/identity-access/context";
import { saveTypeSettingAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.parentUpdates;
const field = "min-h-11 rounded-md border border-slate-400 px-2";

/** The institute's update types, frequency caps and heading language (Phase 73). */
export default async function ParentUpdateSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ outcome?: string }>;
}) {
  const access = await requirePermission("parent_updates.manage");
  const { outcome } = await searchParams;
  const settings = await getTypeSettings(getDb(), access);
  if (!settings) return <Alert variant="info">{m.off}</Alert>;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/parent-updates"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.title}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.settingsTitle}</h1>
        <p className="text-slate-700">{m.settingsIntro}</p>
      </div>
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      {settings.map((s) => (
        <form
          key={s.type}
          action={saveTypeSettingAction}
          className="flex flex-col gap-3 rounded-md border border-slate-300 p-4"
        >
          <h2 className="text-lg font-semibold">{m.types[s.type]}</h2>
          <input type="hidden" name="type" value={s.type} />
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              name="enabled"
              defaultChecked={s.enabled}
              className="h-5 w-5"
            />
            {m.enabled}
          </label>
          <label className="flex flex-col gap-1">
            {m.minDays}
            <input
              type="number"
              name="minDaysBetween"
              min={1}
              max={90}
              required
              defaultValue={s.minDaysBetween}
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            {m.language}
            <select name="language" defaultValue={s.language} className={field}>
              {PARENT_UPDATE_LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {m.languages[l]}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            className="min-h-11 self-start rounded-md border border-slate-500 px-4 font-medium"
          >
            {m.save}
          </button>
        </form>
      ))}
    </div>
  );
}
